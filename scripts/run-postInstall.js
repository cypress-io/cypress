const { execSync } = require('child_process')

const executionEnv = process.env.CI ? 'ci' : 'local'

const postInstallCommands = {
  local: 'patch-package --error-on-warn && install-electron && yarn workspace @packages/server sync-cloud-validations && yarn dedupe-lockfile && lerna run rebuild-better-sqlite3-if-needed --scope @packages/server && yarn build',
  ci: 'patch-package --error-on-warn && install-electron && yarn workspace @packages/server sync-cloud-validations && lerna run rebuild-better-sqlite3-if-needed --scope @packages/server',
}

execSync(postInstallCommands[executionEnv], {
  stdio: 'inherit',
})
