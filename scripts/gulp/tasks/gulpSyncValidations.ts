import fs from 'fs-extra'
import path from 'path'
import { resolveDevelopmentCloudWorkspaceUrl } from '../../../packages/config/src/developmentCloudWorkspaceUrl'

const INTERNAL_CLOUD_ENV = process.env.CYPRESS_INTERNAL_ENV || 'production'

const CY_CLOUD_VALIDATION_BASE = {
  test: 'https://api.cypress.io',
  production: 'https://api.cypress.io',
  staging: 'https://api-staging.cypress.io',
  development: 'http://localhost:1234',
}

const VALIDATION_BASE = resolveDevelopmentCloudWorkspaceUrl(CY_CLOUD_VALIDATION_BASE[INTERNAL_CLOUD_ENV], INTERNAL_CLOUD_ENV)

const OUTPUT_FOLDER = path.join(__dirname, '../../../system-tests/lib/validations')

async function fetchUrl (url: string) {
  try {
    return await fetch(url)
  } catch (err) {
    // Native fetch rejects with only "fetch failed" and keeps the network
    // reason (e.g. ECONNREFUSED) on `cause`, which gulp doesn't print. When a
    // host resolves to both IPv6 and IPv4, as localhost often does, `cause` is
    // an AggregateError with an empty message and one error per address.
    const cause = err instanceof Error && 'cause' in err ? err.cause : err
    const causes = cause instanceof AggregateError ? cause.errors : [cause]
    const reason = causes.map((c) => c instanceof Error ? c.message : String(c)).join('; ')

    throw new Error(`request to ${url} failed, reason: ${reason}`, { cause: err })
  }
}

export async function syncCloudValidations () {
  const [validationsResponse, typesResponse] = await Promise.all([
    fetchUrl(`${VALIDATION_BASE}/cypress-app/validations`),
    fetchUrl(`${VALIDATION_BASE}/cypress-app/validations/types`),
  ])
  const [validations, validationsTypes] = await Promise.all([
    validationsResponse.text(),
    typesResponse.text(),
  ])

  await fs.ensureDir(OUTPUT_FOLDER)

  await Promise.all([
    fs.promises.writeFile(path.join(OUTPUT_FOLDER, 'cloudValidations.js'), validations),
    fs.promises.writeFile(path.join(OUTPUT_FOLDER, 'cloudValidations.d.ts'), validationsTypes),
  ])
}

export async function ensureCloudValidations () {
  if (!fs.existsSync(path.join(OUTPUT_FOLDER, 'cloudValidations.js')) || !fs.existsSync(path.join(OUTPUT_FOLDER, 'cloudValidations.d.ts'))) {
    await syncCloudValidations()
  }
}
