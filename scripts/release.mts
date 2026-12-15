import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { stdin, stdout } from 'node:process'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs, styleText } from 'node:util'
import semver from 'semver'
import { claudeEnv } from './draft-changelog.mts'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const REPO = 'cypress-io/cypress'
const PLATFORM_WORKFLOWS = ['linux-x64', 'linux-arm64', 'darwin-x64', 'darwin-arm64', 'windows']

export type Workflow = { name: string, status: string, created_at: string }

export type GitHub = (method: string, route: string, body?: unknown) => Promise<{ status: number, data: any }>

// `rerun` lists the steps --from reopened, so a step that would otherwise keep what it made earlier redoes it.
type State = { sha: string, branch: string, version: string, done: string[], rerun?: string[] }
type Options = { replace: boolean }
type Context = State & Options & { dir: string, githubToken: string }
export type Need = 'github' | 'claude' | 'aws' | 'cloudflare' | 'npm' | 'cypress-bot'

type Step = {
  id: string
  title: string
  // The title as it's happening, shown while the step runs.
  doing: string
  developOnly?: boolean
  needs?: Need[]
  run: (ctx: Context) => Promise<void>
  // Copies or checks what the step produced in the release folder for later steps; `--skip` runs it too, for a step done by hand.
  save?: (ctx: Pick<Context, 'dir' | 'version' | 'sha'>) => void
  // A file the step writes into the release folder. --from deletes it, so --skip can't accept the old one.
  output?: string
}

const readOutput = (file: string) => {
  if (!existsSync(file)) {
    throw new Stopped(`${file} doesn't exist. Run the step, by hand or with \`yarn release\`, so that it writes the file.`)
  }

  return readFileSync(file)
}

class Stopped extends Error {}

// A rerun adds a workflow with the same name, so only the newest run of each counts.
export const platformResults = (workflows: Workflow[]) => {
  const newest = new Map<string, Workflow>()

  for (const workflow of workflows) {
    const seen = newest.get(workflow.name)

    if (!seen || workflow.created_at > seen.created_at) {
      newest.set(workflow.name, workflow)
    }
  }

  return PLATFORM_WORKFLOWS.map((name) => ({ name, status: newest.get(name)?.status ?? 'never ran' }))
}

export const unfinishedWorkflows = (workflows: Workflow[]) => {
  return platformResults(workflows).filter(({ status }) => status !== 'success').map(({ name, status }) => `${name} (${status})`)
}

// Each platform's pre-release package installs that platform's beta binary.
export const betaPackageUrl = ({ version, branch, sha, platform = `${process.platform}-${process.arch}` }: { version: string, branch: string, sha: string, platform?: string }) => {
  return `https://cdn.cypress.io/beta/npm/${version}/${platform}/${branch}-${sha}/cypress.tgz`
}

export const isOlderPin = (pinned: string, latest: string) => {
  const version = semver.coerce(pinned)

  return !version || semver.lt(version, latest)
}

export const npmTags = (branch: string) => {
  const major = branch.match(/^v(\d+)$/)?.[1]

  if (branch === 'develop') {
    return { publish: 'dev', latest: 'latest' }
  }

  if (!major) {
    throw new Error(`Releases come from develop or vN, not ${branch}`)
  }

  return { publish: `latest-v${major}`, latest: `latest-v${major}` }
}

export const releaseProblems = ({ version, branch, published, current }: { version: string, branch: string, published: boolean, current?: string }) => {
  const major = branch.match(/^v(\d+)$/)?.[1]
  const problems: string[] = []

  if (major && String(semver.major(version)) !== major) {
    problems.push(`${version} is not a ${branch} release`)
  }

  if (published) {
    problems.push(`cypress@${version} is already on npm`)
  }

  // Stops an older commit from being released after a newer one.
  if (current && !semver.gt(version, current)) {
    problems.push(`cypress@${version} is not newer than ${npmTags(branch).latest} (${current})`)
  }

  return problems
}

const expectOk = ({ status, data }: { status: number, data: any }, what: string) => {
  if (status < 200 || status >= 300) {
    throw new Error(`${what} returned ${status}: ${JSON.stringify(data)}`)
  }

  return data
}

// Finds a tag or release an earlier run made, so a rerun after a partial failure finishes the job.
export const tagAndRelease = async (github: GitHub, { version, sha, branch }: { version: string, sha: string, branch: string }) => {
  const tag = `v${version}`
  const ref = await github('GET', `repos/${REPO}/git/ref/tags/${tag}`)
  const tagCreated = ref.status === 404

  if (tagCreated) {
    const object = expectOk(await github('POST', `repos/${REPO}/git/tags`, { tag, message: tag, object: sha, type: 'commit' }), `Creating the ${tag} tag`)

    expectOk(await github('POST', `repos/${REPO}/git/refs`, { ref: `refs/tags/${tag}`, sha: object.sha }), `Creating refs/tags/${tag}`)
  } else {
    let tagged = expectOk(ref, `GET git/ref/tags/${tag}`).object

    if (tagged.type === 'tag') {
      tagged = expectOk(await github('GET', `repos/${REPO}/git/tags/${tagged.sha}`), `GET git/tags/${tagged.sha}`).object
    }

    if (tagged.sha !== sha) {
      throw new Error(`${tag} already exists and points at ${tagged.sha}, not ${sha}`)
    }
  }

  const existing = await github('GET', `repos/${REPO}/releases/tags/${tag}`)

  if (existing.status !== 404) {
    return { url: expectOk(existing, `GET releases/tags/${tag}`).html_url, tagCreated, releaseCreated: false }
  }

  // A previous major must not become the repository's latest release.
  const release = expectOk(await github('POST', `repos/${REPO}/releases`, {
    tag_name: tag,
    name: tag,
    body: `Changelog: https://docs.cypress.io/app/references/changelog#${version.replaceAll('.', '-')}`,
    make_latest: branch === 'develop' ? 'true' : 'false',
  }), `Creating the ${tag} release`)

  return { url: release.html_url, tagCreated, releaseCreated: true }
}

const git = (...args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim()

const say = (line: string) => process.stdout.write(`${line}\n`)

const warn = (line: string) => say(styleText('yellow', `Warning: ${line}`))

// Tokens are passed through `env`, never `args`, so the echoed command holds no secrets.
const run = (command: string, args: string[], env: Record<string, string> = {}) => {
  say(styleText('dim', `$ ${[command, ...args].map((arg) => (/^[\w@./:=-]+$/.test(arg) ? arg : `'${arg}'`)).join(' ')}`))

  const result = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } })

  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited with ${result.status}`)
  }
}

const ask = async (question: string) => {
  // A closed input, such as piped stdin that has run out, counts as no.
  if (stdin.readableEnded) {
    say(`${question} (y/N) no answer, so no`)

    return false
  }

  const rl = createInterface({ input: stdin, output: stdout })

  try {
    const answer = await new Promise<string>((resolve) => {
      rl.once('close', () => resolve(''))
      rl.question(`${styleText('bold', question)} (y/N) `).then(resolve, () => resolve(''))
    })

    return ['y', 'yes'].includes(answer.trim().toLowerCase())
  } finally {
    rl.close()
  }
}

const confirm = async (question: string) => {
  if (!await ask(question)) {
    throw new Stopped('Run `yarn release` again to continue from this step.')
  }
}

const requireEnv = (...names: string[]) => {
  const missing = names.filter((name) => !process.env[name])

  if (missing.length) {
    throw new Stopped(`Set ${missing.join(', ')} (from 1Password), then run \`yarn release\` again to continue from this step.`)
  }
}

// Matches the profile scripts/binary/util/upload.js reads credentials from.
const awsProfile = () => process.env.AWS_PROFILE || 'prod'

const awsSignedIn = () => {
  const check = spawnSync('aws', ['sts', 'get-caller-identity', '--profile', awsProfile()], { stdio: 'ignore' })

  if (check.error) {
    throw new Error(`Could not run the AWS CLI (${check.error.message}). Install it and set up the \`${awsProfile()}\` profile as the guide's prerequisites describe.`)
  }

  return check.status === 0
}

// Runs a login command only after the releaser agrees, then checks that it worked.
const offerLogin = async (problem: string, command: string[], check: () => boolean) => {
  say(problem)

  if (!await ask(`Run \`${command.join(' ')}\` now?`)) {
    return false
  }

  try {
    run(command[0], command.slice(1))
  } catch {
    return false
  }

  return check()
}

// An SSO session can expire during a release, which would otherwise surface as an S3 error partway through a copy.
const ensureAwsSession = async () => {
  if (awsSignedIn()) {
    say(`The AWS SSO session for the \`${awsProfile()}\` profile is valid.`)

    return
  }

  if (!await offerLogin(`The AWS SSO session for the \`${awsProfile()}\` profile has expired or was never started.`, ['aws', 'sso', 'login', '--profile', awsProfile()], awsSignedIn)) {
    throw new Stopped(`Sign in with \`aws sso login --profile ${awsProfile()}\`.`)
  }
}

// The changelog draft runs on claude-opus-5-5, which older Claude Code versions can't use.
const CLAUDE_CODE_MIN_VERSION = '2.1.280'

const output = (command: string, args: string[], env = process.env) => {
  const result = spawnSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env })

  return result.error ? null : { ok: result.status === 0, stdout: result.stdout.trim() }
}

export const needsFor = (todo: { needs?: Need[] }[]) => [...new Set(todo.flatMap((step) => step.needs ?? []))]

// Checks every login and setting the remaining steps use, offering to log in where a command can, so a missing one
// stops the release before it starts instead of partway through.
const preflight = async (needs: Need[]) => {
  const missing: string[] = []
  const env = (names: string[], what: string) => {
    const unset = names.filter((name) => !process.env[name])

    if (unset.length) {
      missing.push(`Set ${unset.join(', ')} (${what}, in 1Password).`)
    } else {
      say(`${what}: set.`)
    }
  }

  if (needs.length) {
    say('Checking the logins and settings the remaining steps use:')
  }

  for (const need of needs) {
    if (need === 'github') {
      const signedIn = () => !!output('gh', ['auth', 'token'])?.ok

      if (process.env.GH_TOKEN) {
        const login = await githubLogin(process.env.GH_TOKEN)

        if (login) {
          say(`GitHub: using GH_TOKEN, as ${login}.`)
        } else {
          missing.push('GitHub rejects GH_TOKEN. Unset it to use your `gh` login, or set it to a working token.')
        }
      } else if (!output('gh', ['--version'])) {
        missing.push('Install the GitHub CLI and run `gh auth login`, or set GH_TOKEN.')
      } else if (signedIn() || await offerLogin('GitHub: the gh CLI is not logged in.', ['gh', 'auth', 'login'], signedIn)) {
        const login = await githubLogin(ghToken())

        if (login) {
          say(`GitHub: logged in with the gh CLI as ${login}.`)
        } else {
          missing.push('GitHub rejects the gh CLI\'s token. Log in again with `gh auth login`.')
        }
      } else {
        missing.push('Log in with `gh auth login`, or set GH_TOKEN.')
      }
    }

    if (need === 'npm') {
      const whoami = () => output('npm', ['whoami'])

      if (whoami()?.ok || await offerLogin('npm: not logged in.', ['npm', 'login'], () => !!whoami()?.ok)) {
        say(`npm: logged in as ${whoami()?.stdout}.`)
      } else {
        missing.push('Log in with `npm login`, as a user who can publish cypress.')
      }
    }

    if (need === 'claude') {
      const installed = () => semver.coerce(output('claude', ['--version'], claudeEnv())?.stdout)
      const signedIn = () => {
        try {
          return JSON.parse(output('claude', ['auth', 'status'], claudeEnv())?.stdout ?? '{}').loggedIn === true
        } catch {
          return false
        }
      }
      const current = () => !!installed() && semver.gte(installed()!, CLAUDE_CODE_MIN_VERSION)

      if (!installed()) {
        missing.push('Install Claude Code for the changelog draft.')
      } else if (!current() && !await offerLogin(`Claude: Claude Code ${installed()} is older than ${CLAUDE_CODE_MIN_VERSION}, which the changelog draft needs.`, ['claude', 'update'], current)) {
        missing.push(`Update Claude Code to ${CLAUDE_CODE_MIN_VERSION} or newer with \`claude update\`.`)
      } else if (signedIn() || await offerLogin('Claude: Claude Code is not logged in.', ['claude', 'auth', 'login'], signedIn)) {
        say(`Claude: Claude Code ${installed()} is logged in.`)
      } else {
        missing.push('Log in with `claude auth login`.')
      }
    }

    if (need === 'aws') {
      try {
        await ensureAwsSession()
      } catch (err: any) {
        missing.push(err.message)
      }
    }

    if (need === 'cloudflare') {
      env(['CF_TOKEN', 'CF_ZONEID'], 'Cloudflare')
    }

    if (need === 'cypress-bot') {
      env(['GITHUB_APP_ID', 'GITHUB_APP_CYPRESS_INSTALLATION_ID', 'GITHUB_PRIVATE_KEY'], 'cypress-bot GitHub App')
    }
  }

  if (missing.length) {
    throw new Stopped(`Before the release can start:\n${missing.map((line) => `- ${line}`).join('\n')}\nThen run \`yarn release\` again.`)
  }
}

const githubLogin = async (token: string): Promise<string | undefined> => {
  const res = await fetch('https://api.github.com/user', { headers: { Authorization: `Bearer ${token}` } })

  return res.ok ? (await res.json()).login : undefined
}

const json = async (url: string) => {
  const res = await fetch(url)

  return res.ok ? res.json() : null
}

const distTags = async (): Promise<Record<string, string>> => {
  const res = await fetch('https://registry.npmjs.org/-/package/cypress/dist-tags')

  if (!res.ok) {
    throw new Error(`The npm registry returned ${res.status} for the cypress dist-tags`)
  }

  return res.json()
}

const isPublished = async (version: string) => {
  const res = await fetch(`https://registry.npmjs.org/cypress/${version}`)

  if (res.status !== 200 && res.status !== 404) {
    throw new Error(`The npm registry returned ${res.status} for cypress@${version}`)
  }

  return res.status === 200
}

const waitForDistTag = async (tag: string, version: string) => {
  for (let attempt = 0; attempt < 20; attempt++) {
    let current: string

    try {
      current = (await distTags())[tag]
    } catch (err: any) {
      current = `unknown (${err.message})`
    }

    if (current === version) {
      say(`dist-tags.${tag} is ${version}.`)

      return
    }

    say(`dist-tags.${tag} is ${current}, waiting for ${version}`)
    await new Promise((resolve) => setTimeout(resolve, 30_000))
  }

  throw new Error(`dist-tags.${tag} never reached ${version}`)
}

// Pipelines are listed newest first, and none for a commit is created before the commit itself.
export const pastCommit = (pipelines: { created_at: string }[], committedAt: string) => {
  return pipelines.length > 0 && Date.parse(pipelines[pipelines.length - 1].created_at) < Date.parse(committedAt)
}

export const workflowsFor = async (sha: string, branch: string, committedAt: string) => {
  const workflows: Workflow[] = []
  let pageToken: string | undefined

  while (true) {
    const res = await json(`https://circleci.com/api/v2/project/gh/${REPO}/pipeline?branch=${encodeURIComponent(branch)}${pageToken ? `&page-token=${pageToken}` : ''}`)

    if (!res) {
      throw new Error(`Could not list the CircleCI pipelines on ${branch}`)
    }

    for (const pipeline of res.items.filter((item: any) => item.vcs?.revision === sha)) {
      let workflowPage: string | undefined

      do {
        const res = await json(`https://circleci.com/api/v2/pipeline/${pipeline.id}/workflow${workflowPage ? `?page-token=${workflowPage}` : ''}`)

        if (!res) {
          throw new Error(`Could not list the CircleCI workflows of pipeline ${pipeline.number}`)
        }

        workflows.push(...res.items)
        workflowPage = res.next_page_token ?? undefined
      } while (workflowPage)
    }

    if (!res.next_page_token || pastCommit(res.items, committedAt)) {
      break
    }

    pageToken = res.next_page_token
  }

  return workflows
}

const github = (token: string): GitHub => {
  return async (method, route, body) => {
    const res = await fetch(`https://api.github.com/${route}`, {
      method,
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })

    return { status: res.status, data: await res.json().catch(() => null) }
  }
}

export type DockerPr = { url: string, state: string, checks: string | null, approvals: number, changesRequested: boolean }

// `wait` while its checks run or it waits for a review; `ask` when it can't become ready on its own.
export const dockerPrStatus = (pr: DockerPr | null, version: string): { kind: 'ready' | 'wait' | 'ask', message: string } => {
  if (!pr) {
    return { kind: 'ask', message: `There's no cypress-docker-images PR from cypress-${version}-release-prep.` }
  }

  if (pr.state === 'MERGED') {
    return { kind: 'ready', message: `The cypress-docker-images PR is merged: ${pr.url}` }
  }

  if (pr.state !== 'OPEN') {
    return { kind: 'ask', message: `The cypress-docker-images PR is ${pr.state.toLowerCase()}: ${pr.url}` }
  }

  if (!pr.checks || ['PENDING', 'EXPECTED'].includes(pr.checks)) {
    return { kind: 'wait', message: `Waiting for the cypress-docker-images PR's checks: ${pr.url}` }
  }

  if (pr.checks !== 'SUCCESS') {
    return { kind: 'ask', message: `The cypress-docker-images PR's checks failed: ${pr.url}` }
  }

  if (pr.changesRequested) {
    return { kind: 'ask', message: `The cypress-docker-images PR has changes requested: ${pr.url}` }
  }

  if (!pr.approvals) {
    return { kind: 'wait', message: `The cypress-docker-images PR's checks passed. Waiting for an approving review: ${pr.url}` }
  }

  return { kind: 'ready', message: `The cypress-docker-images PR's checks passed and it's approved: ${pr.url}` }
}

const dockerPr = async (token: string, version: string): Promise<DockerPr | null> => {
  const query = `query($head: String!) {
    repository(owner: "cypress-io", name: "cypress-docker-images") {
      pullRequests(headRefName: $head, first: 1, orderBy: { field: CREATED_AT, direction: DESC }) {
        nodes {
          url state reviewDecision
          reviews(states: APPROVED) { totalCount }
          commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
        }
      }
    }
  }`
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ query, variables: { head: `cypress-${version}-release-prep` } }),
  })
  const body = await res.json().catch(() => null)

  if (!res.ok || !body?.data) {
    throw new Error(`Looking up the cypress-docker-images PR returned ${res.status}: ${JSON.stringify(body?.errors ?? body)}`)
  }

  const pr = body.data.repository.pullRequests.nodes[0]

  return pr ? {
    url: pr.url,
    state: pr.state,
    checks: pr.commits.nodes[0]?.commit.statusCheckRollup?.state ?? null,
    approvals: pr.reviews.totalCount,
    changesRequested: pr.reviewDecision === 'CHANGES_REQUESTED',
  } : null
}

// The new images have to build before users are pointed at the version they ship.
const waitForDockerPr = async (token: string, version: string) => {
  let last = ''

  for (;;) {
    const { kind, message } = dockerPrStatus(await dockerPr(token, version), version)

    if (kind === 'ready') {
      say(message)

      return
    }

    if (kind === 'ask') {
      say(styleText('yellow', message))
      await confirm('Continue anyway?')

      return
    }

    if (message !== last) {
      say(`${message}\nChecking every minute. Press Ctrl-C to stop, and run the release again to continue from this step.`)
      last = message
    }

    await new Promise((resolve) => setTimeout(resolve, 60_000))
  }
}

const releaseDataCommand = (dir: string) => ['scripts/semantic-commits/save-binary-release-data.js', '--out', dir]

const saveReleaseData = ({ dir, version }: Pick<Context, 'dir' | 'version' | 'sha'>) => {
  const file = path.join(dir, 'releaseData.json')

  if (!existsSync(file)) {
    throw new Stopped(`${file} doesn't exist. Write it with \`node ${releaseDataCommand(dir).join(' ')}\`, or run the step with \`yarn release\`.`)
  }

  const data = readFileSync(file)
  const { nextVersion, prsInRelease } = JSON.parse(data.toString())

  if (nextVersion !== version) {
    throw new Error(`The release data is for ${nextVersion}, not ${version}`)
  }

  if (!prsInRelease?.length) {
    throw new Error('The release data lists no pull requests. Check that GitHub accepts the token, then run the step again.')
  }

  say(`Saved the release data for ${version} to ${file}.`)
}

type PackageJson = { version?: string, buildInfo?: { stable?: boolean, commitSha?: string } }

export const packageProblems = (pkg: PackageJson, { version, sha }: { version: string, sha: string }) => {
  return [
    pkg.version !== version && `is version ${pkg.version}, not ${version}`,
    pkg.buildInfo?.commitSha !== sha && `was built from ${pkg.buildInfo?.commitSha ?? 'an unknown commit'}, not ${sha}`,
    pkg.buildInfo?.stable !== true && 'is not marked stable',
  ].filter((problem): problem is string => !!problem)
}

// A leftover package from an earlier release would otherwise be tested and published as this one.
const savePackage = ({ dir, version, sha }: Pick<Context, 'dir' | 'version' | 'sha'>) => {
  const file = '/tmp/cypress-prod.tgz'
  const tgz = readOutput(file)
  const problems = packageProblems(JSON.parse(execFileSync('tar', ['-xzOf', file, 'package/package.json'], { encoding: 'utf8' })), { version, sha })

  if (problems.length) {
    throw new Error(`${file} ${problems.join(', ')}. Build it again with \`yarn prepare-release-artifacts\`.`)
  }

  writeFileSync(path.join(dir, 'cypress-prod.tgz'), tgz)
  say(`Saved the npm package to ${path.join(dir, 'cypress-prod.tgz')}.`)
}

const steps: Step[] = [
  {
    id: 'check',
    title: 'Check that this commit can be released',
    doing: 'Checking that this commit can be released',
    async run ({ sha, branch, version }) {
      say(`Looking up the CircleCI workflows for ${sha.slice(0, 10)}...`)

      const workflows = await workflowsFor(sha, branch, git('show', '-s', '--format=%cI', sha))

      for (const { name, status } of platformResults(workflows)) {
        say(`  ${name}: ${status}`)
      }

      const latestTag = npmTags(branch).latest
      const published = await isPublished(version)
      const current = (await distTags())[latestTag]

      say(`cypress@${version} is ${published ? 'already' : 'not yet'} on npm. ${latestTag} is ${current ?? 'not set'}.`)

      const problems = [
        ...unfinishedWorkflows(workflows).map((workflow) => `Every platform workflow for ${sha.slice(0, 10)} must pass: ${workflow}`),
        ...releaseProblems({ version, branch, published, current }),
      ]

      if (problems.length) {
        throw new Error(problems.join('\n'))
      }

      const pinned = JSON.parse(readFileSync(path.join(ROOT, 'packages/example/package.json'), 'utf8')).devDependencies['cypress-example-kitchensink']
      const latestKitchensink = (await json('https://registry.npmjs.org/cypress-example-kitchensink/latest'))?.version

      if (!latestKitchensink) {
        warn(`could not read the latest cypress-example-kitchensink from npm. packages/example pins ${pinned}.`)
      } else if (isOlderPin(pinned, latestKitchensink)) {
        say(`packages/example pins cypress-example-kitchensink ${pinned}, but ${latestKitchensink} is on npm. Shipping ${latestKitchensink} needs the step 3 release PR and a new build.`)
        await confirm(`Release with cypress-example-kitchensink ${pinned}?`)
      } else {
        say(`packages/example pins cypress-example-kitchensink ${pinned}; ${latestKitchensink} is the latest on npm.`)
      }

      // Broken links don't block the release, since fixing one needs a new commit and build.
      try {
        run('node', ['scripts/check-on-cypress-links.mts'])
      } catch {
        warn('some on.cypress.io links in shipped code do not resolve.')
      }

      await confirm(`Release cypress@${version} from ${branch} at ${sha}?`)
    },
  },
  {
    id: 'pre-release',
    title: 'Smoke test the pre-release build',
    doing: 'Smoke testing the pre-release build',
    async run ({ version, branch, sha }) {
      const url = betaPackageUrl({ version, branch, sha })

      if (!(await fetch(url, { method: 'HEAD' })).ok) {
        throw new Error(`There is no pre-release package for this platform at ${url}`)
      }

      say(`Install the pre-release build in a test project (npm i -D cypress@${url}) or globally (npm install -g ${url}).`)
      say('Then open a project with `cypress open` and run a quick test, as step 1 of the guide describes.')
      await confirm('Does the pre-release build work?')
    },
  },
  {
    id: 'release-data',
    title: 'Save the issues and pull requests in the release',
    doing: 'Saving the issues and pull requests in the release',
    needs: ['github'],
    async run (ctx) {
      // It covers what merged after `latest`, so it has to be saved before `latest` moves.
      run('node', releaseDataCommand(ctx.dir), { GH_TOKEN: ctx.githubToken })
      saveReleaseData(ctx)
    },
    save: saveReleaseData,
    output: 'releaseData.json',
  },
  {
    id: 'changelog',
    title: 'Draft the changelog section and open the docs PR',
    doing: 'Drafting the changelog section and opening the docs PR',
    needs: ['github', 'claude'],
    async run ({ githubToken, version, rerun }) {
      run('node', ['scripts/draft-changelog.mts', '--version', version, ...(rerun?.includes('changelog') ? ['--redraft'] : [])], { RELEASE_GITHUB_TOKEN: githubToken })
    },
  },
  {
    id: 'artifacts',
    title: 'Move the binaries to desktop/ and build the npm package',
    doing: 'Moving the binaries to desktop/ and building the npm package',
    needs: ['aws', 'cloudflare'],
    async run (ctx) {
      const { sha, version, branch, replace } = ctx

      requireEnv('CF_TOKEN', 'CF_ZONEID')
      await ensureAwsSession()
      run('yarn', ['prepare-release-artifacts', '--sha', sha, '--version', version, '--branch', branch, ...(replace ? ['--replace'] : [])])
      savePackage(ctx)
    },
    save: savePackage,
  },
  {
    id: 'test-package',
    title: 'Test the npm package',
    doing: 'Testing the npm package',
    async run ({ dir }) {
      say('In a test project, install the package and run Cypress with it:')
      say(styleText('cyan', `  npm install -D ${path.join(dir, 'cypress-prod.tgz')}`))
      await confirm('Did it install and run?')
    },
  },
  {
    id: 'publish',
    title: 'Publish to npm',
    doing: 'Publishing to npm',
    needs: ['npm'],
    async run ({ dir, version, branch }) {
      const tag = npmTags(branch).publish

      if (await isPublished(version)) {
        say(`cypress@${version} is already on npm, so it isn't published again.`)
      } else {
        run('npm', ['whoami'])
        await confirm(`Publish cypress@${version} under the ${tag} tag? This can't be undone.`)
        run('npm', ['publish', path.join(dir, 'cypress-prod.tgz'), '--tag', tag])
      }

      await waitForDistTag(tag, version)
    },
  },
  {
    id: 'docker-pr',
    title: 'Open the cypress-docker-images PR',
    doing: 'Opening the cypress-docker-images PR',
    needs: ['github'],
    async run ({ githubToken, version, branch }) {
      run('node', ['scripts/open-docker-images-pr.mts', '--version', version, '--branch', branch], { RELEASE_GITHUB_TOKEN: githubToken })
    },
  },
  {
    id: 'smoke-test',
    title: 'Smoke test the published version',
    doing: 'Smoke testing the published version',
    async run ({ version }) {
      await confirm(`Smoke test cypress@${version} from npm (step 10). Did it work?`)
    },
  },
  {
    id: 'promote',
    title: 'Move the latest npm tag',
    doing: 'Moving the latest npm tag',
    developOnly: true,
    needs: ['npm', 'github'],
    async run ({ version, githubToken }) {
      await waitForDockerPr(githubToken, version)

      const current = (await distTags()).latest

      if (current === version) {
        say(`latest already points at cypress@${version}.`)
      } else {
        await confirm(`Point latest at cypress@${version}? It points at ${current} now.`)
        run('npm', ['dist-tag', 'add', `cypress@${version}`])
      }

      await waitForDistTag('latest', version)
    },
  },
  {
    id: 'manifest',
    title: 'Update the download manifest',
    doing: 'Updating the download manifest',
    needs: ['aws', 'cloudflare'],
    async run ({ version }) {
      requireEnv('CF_TOKEN', 'CF_ZONEID')
      await ensureAwsSession()
      run('yarn', ['binary-release', '--version', version])
    },
  },
  {
    id: 'merge-prs',
    title: 'Merge the docs and Docker images PRs',
    doing: 'Merging the docs and Docker images PRs',
    needs: ['github'],
    async run ({ version, githubToken }) {
      await waitForDockerPr(githubToken, version)

      // The release comments link to the changelog section, so it has to be live first.
      await confirm('Merge the docs PR and the Docker images PR (step 15). Done?')
    },
  },
  {
    id: 'example',
    title: 'Deploy example.cypress.io',
    doing: 'Deploying example.cypress.io',
    developOnly: true,
    async run ({ version }) {
      run('yarn', ['workspace', '@packages/example', 'build'])
      await confirm(`Look over ${path.join(ROOT, 'packages/example/build')}. Deploy it to example.cypress.io?`)
      // `deploy` would build again first, so what ships could differ from what was looked over.
      run('yarn', ['workspace', '@packages/example', 'run', 'gh-pages', '-d', 'build', '-b', 'gh-pages', '--message', `chore: deploy example for ${version}`])
    },
  },
  {
    id: 'github-release',
    title: 'Tag the commit and create the GitHub release',
    doing: 'Tagging the commit and creating the GitHub release',
    needs: ['github'],
    async run ({ githubToken, version, sha, branch }) {
      await confirm(`Tag ${sha} as v${version} and create the GitHub release?`)
      const { url, tagCreated, releaseCreated } = await tagAndRelease(github(githubToken), { version, sha, branch })

      say(`${tagCreated ? 'Created' : 'Found'} the v${version} tag on ${sha.slice(0, 10)}, and ${releaseCreated ? 'created' : 'found'} the release: ${url}`)
    },
  },
  {
    id: 'comments',
    title: 'Comment on the issues and pull requests in the release',
    doing: 'Commenting on the issues and pull requests in the release',
    needs: ['cypress-bot'],
    async run ({ dir, version }) {
      requireEnv('GITHUB_APP_ID', 'GITHUB_APP_CYPRESS_INSTALLATION_ID', 'GITHUB_PRIVATE_KEY')

      const args = ['scripts/post-release-comments.mts', '--release-data', path.join(dir, 'releaseData.json'), '--version', version]

      run('node', [...args, '--dry-run'])
      await confirm('Post these comments as cypress-bot?')
      run('node', args)
    },
  },
]

export const remainingSteps = <T extends { id: string, developOnly?: boolean }>(all: T[], { branch, done }: { branch: string, done: string[] }) => {
  return all.filter((step) => !done.includes(step.id) && (branch === 'develop' || !step.developOnly))
}

export const rerunFrom = <T extends { id: string }>(all: T[], done: string[], from: string): T[] => {
  if (done.includes('publish')) {
    throw new Error('--from can\'t run steps again once cypress is on npm: the check, release data and changelog compare against npm, and the Docker images PR step keeps an open PR. Redo a step by hand from the guide, then pass --skip if it\'s the next one.')
  }

  const start = /^\d+$/.test(from) ? Number(from) - 1 : all.findIndex((step) => step.id === from)

  if (!all[start]) {
    throw new Error(`--from ${from} isn't a step. Pass a step's number, 1 to ${all.length}, or its id: ${all.map((step) => step.id).join(', ')}.`)
  }

  return all.slice(start).filter((step) => done.includes(step.id))
}

const ghToken = () => {
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  } catch {
    throw new Error('Install the GitHub CLI and run `gh auth login`, or set GH_TOKEN.')
  }
}

const main = async () => {
  const { values: { branch = 'develop', 'dry-run': dryRun, replace, skip, from } } = parseArgs({
    options: {
      'branch': { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      // Lets move-binaries overwrite binaries already in desktop/X.Y.Z from another commit.
      'replace': { type: 'boolean', default: false },
      // Marks the next step done, for one the releaser finished by hand.
      'skip': { type: 'boolean', default: false },
      // Runs a finished step, and every finished step after it, again. Takes the step's number or id.
      'from': { type: 'string' },
    },
  })

  npmTags(branch)

  // Nothing under scripts/ ships, so a fixed or newer copy of the release scripts can run on the release commit.
  if (git('status', '--porcelain', '--untracked-files=no', '--', '.', ':(exclude)scripts')) {
    throw new Error('Commit or set aside your changes outside scripts/ first: the release builds and drafts from the checked-out commit.')
  }

  const sha = git('rev-parse', 'HEAD')

  run('git', ['fetch', 'origin', branch])

  if (spawnSync('git', ['merge-base', '--is-ancestor', sha, `origin/${branch}`], { cwd: ROOT }).status !== 0) {
    const problem = `${sha} is not on origin/${branch}. Check out the commit to release from ${branch} and run this again.`

    if (!dryRun) {
      throw new Error(problem)
    }

    warn(problem)
  }

  const dir = path.join(homedir(), '.cypress-release', sha)
  const statePath = path.join(dir, 'state.json')
  // Once `latest` moves, get-next-version gives the following version, so a resumed release reuses the saved one.
  const state: State = existsSync(statePath)
    ? JSON.parse(readFileSync(statePath, 'utf8'))
    : { sha, branch, version: execFileSync('node', ['scripts/get-next-version.js'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n').pop()!, done: [] }

  if (state.branch !== branch) {
    throw new Error(`${sha} is being released from ${state.branch}. Pass --branch ${state.branch}, or delete ${dir} to start over.`)
  }

  const all = remainingSteps(steps, { branch, done: [] })
  const label = (step: Step) => `[${all.indexOf(step) + 1}/${all.length}] ${step.title}`

  say(styleText('bold', `Releasing cypress@${state.version} from ${branch} at ${sha}`))
  say(`Progress is saved in ${dir}.`)

  if (from) {
    const again = rerunFrom(all, state.done, from)

    if (again.length && !dryRun) {
      await confirm(`Run these finished steps again?\n${again.map((step) => `  ${label(step)}`).join('\n')}\n`)
    }

    state.done = state.done.filter((id) => !again.some((step) => step.id === id))
    state.rerun = [...new Set([...state.rerun ?? [], ...again.map((step) => step.id)])]

    if (again.length && !dryRun) {
      for (const { output } of again) {
        if (output) rmSync(path.join(dir, output), { force: true })
      }

      writeFileSync(statePath, JSON.stringify(state, null, 2))
    }
  }

  const todo = remainingSteps(steps, state)

  say(styleText('bold', 'Plan:'))
  say(all.map((step) => (state.done.includes(step.id) ? styleText('dim', `  done  ${label(step)}`) : `        ${label(step)}`)).join('\n'))

  if (state.done.length) {
    say('To run a finished step again, pass --from <its number>.')
  }

  say(todo.length ? '' : 'Nothing left to do.')

  if (dryRun) {
    return
  }

  mkdirSync(dir, { recursive: true })

  if (skip && todo.length) {
    const [step] = todo

    await confirm(`Mark ${label(step)} as done without running it?`)

    try {
      step.save?.({ dir, version: state.version, sha })
    } catch (err: any) {
      process.stderr.write(`\n${styleText(['bold', 'red'], `Could not skip ${label(step)}:`)}\n${err.message}\n`)
      process.exitCode = 1

      return
    }

    state.done.push(step.id)
    state.rerun = state.rerun?.filter((id) => id !== step.id)
    writeFileSync(statePath, JSON.stringify(state, null, 2))
    todo.shift()
    say(`Skipped: ${label(step)}`)
  }

  await preflight(needsFor(todo))

  const githubToken = needsFor(todo).includes('github') ? process.env.GH_TOKEN || ghToken() : ''
  const ctx: Context = { ...state, replace, dir, githubToken }

  for (const step of todo) {
    say(styleText(['bold', 'cyan'], `\n[${all.indexOf(step) + 1}/${all.length}] ${step.doing}...`))

    try {
      await step.run(ctx)
    } catch (err: any) {
      process.stderr.write(`\n${styleText(['bold', err instanceof Stopped ? 'yellow' : 'red'], `${err instanceof Stopped ? 'Stopped' : 'Failed'} at ${label(step)}:`)}\n${err.message}\n`)
      process.exitCode = 1

      return
    }

    state.done.push(step.id)
    state.rerun = state.rerun?.filter((id) => id !== step.id)
    writeFileSync(statePath, JSON.stringify(state, null, 2))
    say(styleText('green', `✔ Done: ${label(step)}`))
  }

  process.stdout.write(`\ncypress@${state.version} is released. Tell the team develop is open (step 20), and update the example projects (step 21).\n`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await main()
  } catch (err: any) {
    process.stderr.write(`${styleText('red', err.message)}\n`)
    process.exitCode = 1
  }
}
