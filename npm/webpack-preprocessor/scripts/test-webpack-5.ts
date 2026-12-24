import execa from 'execa'
import path from 'path'
import pkg from '../package.json'
import fs from 'fs'

const pkgJsonPath = path.join(__dirname, '..', 'package.json')

/**
 * This file installs Webpack 5 and runs the unit and e2e tests for the preprocessor.
 * We read package.json, update the webpack version, then re-run yarn install.
 * After it finishes, pass or fail,
 * we revert the package.json back to the original state.
 *
 * The tests for the example projects (inside of examples) run with Webpack 4.
 * This ensures we have some coverage for both versions.
 */
const main = async () => {
  const originalPkg = JSON.stringify(pkg, null, 2)

  const repoRoot = path.join(__dirname, '..', '..', '..')

  // `--ignore-scripts` skips postinstall, which strips the patches the server loads from disk
  const install = async () => {
    await execa('yarn', ['install', '--ignore-scripts'], { stdio: 'inherit' })

    for (const dir of ['.', 'packages/socket']) {
      await execa(path.join(repoRoot, 'node_modules', '.bin', 'patch-package'), ['--error-on-fail', '--error-on-warn'], { cwd: path.join(repoRoot, dir), stdio: 'inherit' })
    }
  }

  const resetPkg = async () => {
    fs.writeFileSync(pkgJsonPath, originalPkg, 'utf8')
    await install()
  }

  const checkExit = async ({ exitCode, step }) => {
    if (typeof exitCode !== 'number') {
      // eslint-disable-next-line no-console -- the script's progress and errors are meant for the terminal
      console.error(`${step} finished with missing exit code from execa (received ${exitCode})`)
    }

    if (step === 'e2e' || (step === 'unit' && exitCode !== 0)) {
      await resetPkg()
      process.exit(exitCode)
    }
  }

  pkg.dependencies['webpack'] = '^5.39.0'
  delete pkg.devDependencies['@types/webpack']
  delete pkg.devDependencies['webpack']
  // eslint-disable-next-line no-console -- the script's progress and errors are meant for the terminal
  console.log('[@cypress/webpack-preprocessor]: updating package.json...')
  fs.writeFileSync(pkgJsonPath, JSON.stringify(pkg, null, 2))

  // eslint-disable-next-line no-console -- the script's progress and errors are meant for the terminal
  console.log('[@cypress/webpack-preprocessor]: install dependencies...')
  await install()

  const unit = await execa('yarn', ['test-unit'], { stdio: 'inherit' })

  await checkExit({ exitCode: unit.exitCode, step: 'unit' })

  const e2e = await execa('yarn', ['test-e2e'], { stdio: 'inherit' })

  await checkExit({ exitCode: e2e.exitCode, step: 'e2e' })
}

// execute main function if called from command line
main()
