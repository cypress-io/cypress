import _ from 'lodash'
import path from 'path'
import shell from 'shelljs'
import fs from 'fs-extra'

// grab the current version and a few other properties
// from the root package.json
import rootPkg from '@packages/root'

const {
  version,
  description,
  homepage,
  license,
  bugs,
  repository,
  keywords,
} = rootPkg as any

// the rest of properties should come from the package.json in CLI folder
const packageJsonSrc = path.join('package.json')
const packageJsonDest = path.join('build', 'package.json')

function getStdout (cmd: string): string {
  return shell.exec(cmd).trim()
}

// The cypress package bundles its workspace dependencies (the @packages/ ones) and
// publishes no other, so nothing here can turn a `workspace:` spec into a version.
function assertNoWorkspaceSpecs (json: Record<string, unknown>): void {
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    const deps = json[field]

    if (!deps || typeof deps !== 'object') {
      continue
    }

    for (const [name, spec] of Object.entries(deps)) {
      if (typeof spec === 'string' && spec.startsWith('workspace:')) {
        throw new Error(`${field} ${name}: "${spec}" would be published as is. Bundle the package into the cypress build or depend on a published version`)
      }
    }
  }
}

function preparePackageForNpmRelease (json: any, branchName?: string): any {
  // modify the existing package.json
  // to prepare it for releasing to npm
  delete json.devDependencies
  delete json['private']
  // no need to include "nyc" code coverage settings
  delete json.nyc
  delete json.workspaces

  _.extend(json, {
    version,
    buildInfo: {
      commitBranch: branchName || process.env.CIRCLE_BRANCH || getStdout('git branch --show-current'),
      commitSha: getStdout('git rev-parse HEAD'),
      commitDate: new Date(getStdout('git show -s --format=%ci')).toISOString(),
      stable: false,
    },
    // @packages/ dependencies are internal, and included in the cli bundle via rollup
    ...(json.dependencies ? { dependencies: Object.fromEntries(
      Object.entries(json.dependencies || {})
      .filter(([key]) => !key.startsWith('@packages/')),
    ) } : {}),
    description,
    homepage,
    license,
    bugs,
    repository,
    keywords,
    types: 'types', // typescript types
    scripts: {
      postinstall: 'node dist/index.js --exec install',
      size: 't="$(npm pack .)"; wc -c "${t}"; tar tvf "${t}"; rm "${t}";',
    },
  })

  assertNoWorkspaceSpecs(json)

  return json
}

async function makeUserPackageFile (branchName?: string): Promise<any> {
  const json = await fs.readJson(packageJsonSrc)
  const jsonPrepared = preparePackageForNpmRelease(json, branchName)

  await fs.outputJson(packageJsonDest, jsonPrepared, {
    spaces: 2,
  }) // returning package json object makes it easy to test

  return jsonPrepared
}

export default makeUserPackageFile

if (require.main === module) {
  makeUserPackageFile(process.env.BRANCH)
  .catch((err: any) => {
    console.error('Could not write user package file')
    console.error(err)

    process.exit(-1)
  })
}
