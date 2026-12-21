/**
 * To easily test if your release will apply locally, you can run:
 * yarn test-npm-package-release-script
 */
const execa = require('execa')
const fs = require('fs')
const semverSortNewestFirst = require('semver/functions/rcompare')
const SENTINEL_VERSION = '0.0.0-development'
const checkedInBinaryVersion = require('../package.json').version

const { getCurrentBranch, getPackagePath, readPackageJson, independentTagRegex } = require('./utils')

const error = (message) => {
  if (require.main === module) {
    console.error(`\nERROR!`)
    console.error(message)

    process.exit(1)
  } else {
    throw new Error(message)
  }
}

const getTags = async () => {
  const { stdout } = await execa('git', ['tag', '--merged', await getCurrentBranch()])

  return stdout.split('\n')
}

const parseSemanticReleaseOutput = (output) => {
  const currentVersion = (output.match(/associated with version (\d+\.\d+\.\d\S*)/) || [])[1]
  const nextVersion = (output.match(/next release version is (\d+\.\d+\.\d\S*)/) || [])[1]

  return {
    currentVersion,
    nextVersion,
  }
}

const semanticReleaseOptions = () => {
  // Drops yarn's npm_package_* vars: semantic-release masks the value of any env var whose
  // name contains "key", so npm_package_keywords_2=cypress makes every "cypress" in the
  // release notes "[secure]"
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('npm_package_')))

  // semantic-release v19 upgraded to npm v8 which supports workspaces. When
  // running semantic-release, npm thinks that our lerna workspace is an npm
  // workspace. When npm executes commands that modify the workspace, it will
  // check the validity of the workspace. We don't want this to happen since
  // since we don't use npm and our links/peerDependencies make npm unhappy.
  // We disable the workspace update via the NPM_CONFIG_WORKSPACES_UPDATE=false
  // env variable.
  return { env: { ...env, NPM_CONFIG_WORKSPACES_UPDATE: false }, extendEnv: false }
}

// in addition to getting the next version that's going to be released
// this serves as a good double check that the release will work before we actually do it
const getNextVersion = async (name) => {
  // we cannot use the semantic-release javascript api
  // since it will break semantic-release-monorepo plugin
  const { stdout } = await execa('npx', ['lerna', 'exec', '--scope', name, '--', 'npx', '--no-install', 'semantic-release', '--dry-run'], semanticReleaseOptions())

  return parseSemanticReleaseOutput(stdout).nextVersion
}

// we manually check the last version on this branch as opposed to what semantic-release says
// since semantic-release may be not be configured on the current branch for a package
const getCurrentVersion = async (name) => {
  const tags = await getTags()

  const versions = tags
  .map((tag) => (tag.match(independentTagRegex(name)) || [])[1])
  .filter((tag) => tag)
  .sort(semverSortNewestFirst)

  return versions[0]
}

const getPackageVersions = async (packages) => {
  console.log(`Finding package versions...\n`)

  // If package.json still carries the sentinel (i.e. get-next-version --npm hasn't
  // stamped the real version yet), compute it now so injectVersions can substitute
  // the correct version into any dependency that lists cypress as "0.0.0-development".
  let binaryVersion = checkedInBinaryVersion

  if (binaryVersion === SENTINEL_VERSION) {
    binaryVersion = require('child_process')
    .execSync('node ./scripts/get-next-version.js')
    .toString()
    .trim()
  }

  console.log(`Cypress binary: ${binaryVersion}`)

  const versions = {
    cypress: {
      currentVersion: binaryVersion,
      nextVersion: undefined,
    },
  }

  for (const name of packages) {
    console.log(`\n${name}`)

    const currentVersion = await getCurrentVersion(name)
    const nextVersion = await getNextVersion(name)

    console.log(`Current version: ${currentVersion || 'N/A'}`)
    console.log(`Next version: ${nextVersion || 'N/A'}`)

    versions[name] = {
      currentVersion,
      nextVersion,
    }
  }

  return versions
}

const DEPENDENCY_FIELDS = ['dependencies', 'optionalDependencies', 'peerDependencies', 'devDependencies']

// Turns a pnpm `workspace:` spec into the spec pnpm itself would publish, given
// the version of the package it points at (1.5.0 here):
// `workspace:*` and bare `workspace:` become `1.5.0`, `workspace:^` becomes `^1.5.0`,
// `workspace:~` becomes `~1.5.0`, any other range such as `workspace:^1.2.0` becomes
// `^1.2.0`, and an alias such as `workspace:foo@^` becomes `npm:foo@^1.5.0`.
// Returns the target package name alongside, since an alias names a different package.
const parseWorkspaceSpec = (dependency, spec) => {
  let range = spec.slice('workspace:'.length)
  let target = dependency
  let alias = false

  const aliasMatch = range.match(/^((?:@[^/@]+\/)?[^/@]+)@(.*)$/)

  if (aliasMatch) {
    [, target, range] = aliasMatch
    alias = true
  }

  if (range.startsWith('.') || range.startsWith('/')) {
    return { error: `${dependency}: "${spec}" references a workspace package by path, which cannot be published. Use "workspace:*" or a range instead` }
  }

  return {
    target,
    toPublishedSpec: (version) => {
      let published = range

      if (range === '' || range === '*') {
        published = version
      } else if (range === '^' || range === '~') {
        published = `${range}${version}`
      }

      return alias ? `npm:${target}@${published}` : published
    },
  }
}

const isLegacyLocalSpec = (spec) => spec === SENTINEL_VERSION || spec === '*'

// updates a public package's package.json so it can be published:
// - a `workspace:` spec in any dependency field becomes a real version or range
// - a "0.0.0-development" or "*" spec in `dependencies` becomes the dependency's version
// a dependency that is also going to be released from this run gets its new version
const injectVersions = (packagesToRelease, versions, packages) => {
  console.log('\nInjecting versions into package.json files...')

  for (const name of packagesToRelease) {
    console.log(`\nUpdating package.json of ${name}`)

    const info = packages.find((p) => p.name === name)
    const packageJson = readPackageJson(info)
    let changed = false

    for (const field of DEPENDENCY_FIELDS) {
      const deps = packageJson[field]

      if (!deps) {
        continue
      }

      for (const dependency in deps) {
        const spec = deps[dependency]
        const isWorkspaceSpec = spec.startsWith('workspace:')

        if (!isWorkspaceSpec && !(field === 'dependencies' && isLegacyLocalSpec(spec))) {
          continue
        }

        let target = dependency
        let toPublishedSpec = (version) => version

        if (isWorkspaceSpec) {
          const parsed = parseWorkspaceSpec(dependency, spec)

          if (parsed.error) {
            return error(`Could not inject a version into ${name}'s ${field}: ${parsed.error}`)
          }

          ({ target, toPublishedSpec } = parsed)
        }

        let version

        if (versions[target]) {
          version = versions[target].nextVersion || versions[target].currentVersion
        } else if (field === 'devDependencies') {
          // a private workspace package is never published, so its checked-in version
          // is the best we have; devDependencies aren't installed by consumers
          version = (packages.find((p) => p.name === target) || {}).version
        }

        if (!version) {
          return error(`Could not inject a version for ${target} into ${name}'s ${field} since it has no current or next version`)
        }

        deps[dependency] = toPublishedSpec(version)
        changed = true

        console.log(`\t${field} ${dependency}: ${deps[dependency]}`)
      }
    }

    if (packageJson.dependencies || changed) {
      fs.writeFileSync(getPackagePath(info), JSON.stringify(packageJson, null, 2))
    }
  }
}

const releasePackages = async (packages) => {
  console.log(`\nReleasing packages`)

  const failures = []

  // it would make sense to run each release simultaneously with something like Promise.all()
  // however this can cause a race condition within git (git lock throws an error)
  // so we run them one by one to avoid this
  for (const name of packages) {
    console.log(`\nReleasing ${name}...`)
    try {
      const { stdout } = await execa(
        'npx',
        ['lerna', 'exec', '--scope', name, '--', 'npx', '--no-install', 'semantic-release'],
        semanticReleaseOptions(),
      )

      console.log(`Released ${name} successfully:`)
      console.log(stdout)
    } catch (err) {
      failures.push(name)

      console.log(`Releasing ${name} failed:`)
      console.log(err.stack)
    }
  }

  if (failures.length) {
    console.log(`\nThe following packages failed to release:\n- ${failures.join('\n- ')}`)
  } else {
    console.log(`\nAll packages released successfully`)
  }

  return failures.length
}

const getLernaPackages = async () => {
  const { stdout } = await execa('npx', ['lerna', 'la', '--json'])

  return JSON.parse(stdout)
}

// goes through the release process for all of our independent npm projects
const main = async () => {
  // in case no NPM_TOKEN is provided (running a simulation locally),
  // make up a fake one to avoid semantic-release breaking
  if (!process.env.CIRCLECI && !process.env.NPM_TOKEN) {
    process.env.NPM_TOKEN = 1
  }

  const packages = await getLernaPackages()
  const publicPackages = packages
  .filter((pkg) => !pkg.private && !pkg.name.includes('@packages'))
  .map((pkg) => pkg.name)

  console.log(`Found the following public packages: ${publicPackages.join(', ')}\n`)

  const versions = await getPackageVersions(publicPackages)
  const packagesToRelease = Object.keys(versions).filter((key) => versions[key].nextVersion)

  console.log(`\nFound a new release for the following packages: ${packagesToRelease.join(', ')}`)

  if (!packagesToRelease.length) {
    return console.log(`\nThere are no packages to release!`)
  }

  injectVersions(packagesToRelease, versions, packages)

  if (!process.env.CIRCLECI) {
    return error(`Cannot run release process outside of Circle CI`)
  }

  if (process.env.CIRCLE_PULL_REQUEST) {
    return console.log(`Release process cannot be run on a PR`)
  }

  const numFailures = await releasePackages(packagesToRelease)

  if (numFailures) {
    process.exit(numFailures)
  } else {
    console.log(`\n\nRelease process completed successfully!`)
  }
}

// execute main function if called from command line
if (require.main === module) {
  main()
}

module.exports = {
  injectVersions,
  parseSemanticReleaseOutput,
  readPackageJson,
  releasePackages,
}
