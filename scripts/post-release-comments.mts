import { createAppAuth } from '@octokit/auth-app'
import { Octokit } from '@octokit/core'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const OWNER = 'cypress-io'
const REPO = 'cypress'

type ReleaseData = { nextVersion: string, issuesInRelease: string[], prsInRelease: string[] }
type Request = (route: string, params?: Record<string, unknown>) => Promise<{ data: any }>

const THREAD_URL = /^https:\/\/github\.com\/cypress-io\/cypress\/(?:issues|pull)\/(\d+)$/

export const threadNumbers = ({ issuesInRelease, prsInRelease }: ReleaseData) => {
  const numbers = [...issuesInRelease, ...prsInRelease].map((url) => {
    const match = url.match(THREAD_URL)

    if (!match) {
      throw new Error(`${url} is not an issue or pull request in ${OWNER}/${REPO}`)
    }

    return Number(match[1])
  })

  return [...new Set(numbers)]
}

export const releaseComment = (version: string) => {
  return `Released in [\`${version}\`](https://on.cypress.io/changelog#${version.replace(/\./g, '-')}).

This comment thread has been locked. If you are still experiencing this issue after upgrading to Cypress v${version}, please open a new issue.`
}

const hasComment = async (request: Request, issue_number: number, body: string) => {
  for (let page = 1; ; page++) {
    const { data } = await request('GET /repos/{owner}/{repo}/issues/{issue_number}/comments', { owner: OWNER, repo: REPO, issue_number, per_page: 100, page })

    if (data.some((comment: { body?: string }) => comment.body === body)) {
      return true
    }

    if (data.length < 100) {
      return false
    }
  }
}

// Each step checks what is already done, so a rerun after a partial failure
// finishes a thread without commenting twice.
export const closeOutThread = async (request: Request, issue_number: number, version: string) => {
  const params = { owner: OWNER, repo: REPO, issue_number }
  const { data: thread } = await request('GET /repos/{owner}/{repo}/issues/{issue_number}', params)
  const body = releaseComment(version)
  const done: string[] = []

  if (!await hasComment(request, issue_number, body)) {
    await request('POST /repos/{owner}/{repo}/issues/{issue_number}/comments', { ...params, body })
    done.push('commented')
  }

  for (const { name } of thread.labels as { name: string }[]) {
    if (name.startsWith('stage:')) {
      await request('DELETE /repos/{owner}/{repo}/issues/{issue_number}/labels/{name}', { ...params, name })
      done.push(`removed "${name}"`)
    }
  }

  if (!thread.locked) {
    await request('PUT /repos/{owner}/{repo}/issues/{issue_number}/lock', { ...params, lock_reason: 'resolved' })
    done.push('locked')
  }

  return done
}

const main = async () => {
  const { values: { 'release-data': releaseDataPath, version, 'dry-run': dryRun } } = parseArgs({
    options: { 'release-data': { type: 'string' }, 'version': { type: 'string' }, 'dry-run': { type: 'boolean', default: false } },
  })

  if (!releaseDataPath || !version) {
    throw new Error('Usage: GITHUB_APP_ID=… GITHUB_APP_CYPRESS_INSTALLATION_ID=… GITHUB_PRIVATE_KEY=… node scripts/post-release-comments.mts --release-data <releaseData.json> --version X.Y.Z [--dry-run]')
  }

  const releaseData: ReleaseData = JSON.parse(readFileSync(releaseDataPath, 'utf8'))

  if (releaseData.nextVersion !== version) {
    throw new Error(`${releaseDataPath} is for ${releaseData.nextVersion}, not ${version}`)
  }

  const numbers = threadNumbers(releaseData)

  if (dryRun) {
    process.stdout.write(`Would comment on, unlabel and lock ${numbers.map((n) => `#${n}`).join(', ') || 'nothing'}:\n\n${releaseComment(version)}\n`)

    return
  }

  const { GITHUB_APP_ID: appId, GITHUB_APP_CYPRESS_INSTALLATION_ID: installationId, GITHUB_PRIVATE_KEY: privateKey } = process.env

  if (!appId || !installationId || !privateKey) {
    throw new Error('GITHUB_APP_ID, GITHUB_APP_CYPRESS_INSTALLATION_ID and GITHUB_PRIVATE_KEY (base64) must be set')
  }

  const octokit = new Octokit({
    authStrategy: createAppAuth,
    auth: { appId, installationId, privateKey: Buffer.from(privateKey, 'base64').toString() },
  })
  const request: Request = (route, params) => octokit.request(route, params)
  const failed: string[] = []

  for (const number of numbers) {
    try {
      const done = await closeOutThread(request, number, version)

      process.stdout.write(`#${number}: ${done.join(', ') || 'already done'}\n`)
    } catch (err: any) {
      // A deleted or transferred issue can never be finished, so it doesn't fail the job.
      if (err.status === 404 || err.status === 410) {
        process.stdout.write(`#${number}: skipped, GitHub returned ${err.status}\n`)
      } else {
        failed.push(`#${number}: ${err.message}`)
      }
    }
  }

  if (failed.length) {
    throw new Error(`Could not finish ${failed.length} of ${numbers.length} threads:\n${failed.join('\n')}`)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main()
}
