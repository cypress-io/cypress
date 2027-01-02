const { execSync } = require('child_process')

const executionEnv = process.env.CI ? 'ci' : 'local'

const localPostInstall =
  'patch-package --error-on-warn && install-electron && yarn workspace @packages/server sync-cloud-validations && yarn dedupe-lockfile && lerna run rebuild-better-sqlite3 --scope @packages/server && yarn build'

const ciPostInstallSteps = [
  'patch-package --error-on-warn',
  'install-electron',
  'yarn workspace @packages/server sync-cloud-validations',
  'lerna run rebuild-better-sqlite3 --scope @packages/server',
]

// Electron downloads occasionally return 502/503/504 from the CDN during `yarn install` on CI.
const ciElectronInstallAttempts = 3

function run (command) {
  execSync(command, { stdio: 'inherit' })
}

function runWithRetries (command, maxAttempts) {
  let attempt = 0

  while (attempt < maxAttempts) {
    attempt++
    try {
      run(command)

      return
    } catch (err) {
      if (attempt >= maxAttempts) {
        throw err
      }

      const delaySeconds = 15 * attempt

      process.stderr.write(
        `postInstall: "${command}" failed (attempt ${attempt}/${maxAttempts}), retrying in ${delaySeconds}s\n`,
      )

      execSync(`sleep ${delaySeconds}`, { stdio: 'inherit' })
    }
  }
}

if (executionEnv === 'ci') {
  const [patchCommand, electronCommand, ...remainingSteps] = ciPostInstallSteps

  run(patchCommand)
  runWithRetries(electronCommand, ciElectronInstallAttempts)
  for (const step of remainingSteps) {
    run(step)
  }
} else {
  run(localPostInstall)
}
