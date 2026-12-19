import { describe, it } from 'vitest'
import type { ProjectFixtureDir } from '@tooling/system-tests'
import Fixtures from '@tooling/system-tests'
import * as FixturesScaffold from '@tooling/system-tests/lib/dep-installer'
import execa from 'execa'
import path from 'path'
import * as fs from 'fs-extra'

const scaffoldAngularProject = async (project: string) => {
  const projectPath = Fixtures.projectPath(project)

  Fixtures.removeProject(project)
  await Fixtures.scaffoldProject(project)
  await FixturesScaffold.scaffoldProjectNodeModules({ project })
  await fs.remove(path.join(projectPath, 'cypress.config.ts'))
  await fs.remove(path.join(projectPath, 'cypress'))

  return projectPath
}

const runCommandInProject = (command: string, projectPath: string) => {
  const [ex, ...args] = command.split(' ')

  return execa(ex, args, {
    cwd: projectPath,
    stdio: 'inherit',
    env: {
      // The tests run this repo's build, so skip downloading the binary of the released `cypress` that `ng add` installs
      CYPRESS_INSTALL_BINARY: '0',
      // Makes the schematic's builder run Cypress in dev mode
      CYPRESS_ENV: 'test',
    },
  })
}

// Replaces the released `cypress` that `ng add` installs with this repo's `cli`
const useRepoCypress = async (projectPath: string) => {
  const cliPath = path.join(__dirname, '..', '..', '..', 'cli')
  const installedCypress = path.join(projectPath, 'node_modules', 'cypress')

  await fs.remove(installedCypress)
  await fs.ensureDir(installedCypress)

  for (const entry of await fs.readdir(cliPath, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue

    const from = path.join(cliPath, entry.name)
    const to = path.join(installedCypress, entry.name)

    // A symlinked `cypress/angular` would resolve `@angular/*` from the monorepo instead of the project
    if (entry.name === 'angular') {
      await fs.copy(from, to)
    } else {
      await fs.symlink(from, to, entry.isDirectory() ? 'junction' : 'file')
    }
  }
}

const cypressSchematicPackagePath = path.join(__dirname, '..')

const ANGULAR_PROJECTS: ProjectFixtureDir[] = ['angular-21', 'angular-22']

describe('ng add @cypress/schematic / only e2e', { timeout: 1000 * 60 * 5 }, function () {
  for (const project of ANGULAR_PROJECTS) {
    it('should install e2e files by default', async () => {
      const projectPath = await scaffoldAngularProject(project)

      await runCommandInProject(`yarn add @cypress/schematic@file:${cypressSchematicPackagePath}`, projectPath)
      await runCommandInProject('yarn ng add @cypress/schematic --e2e --component --add-ct-specs false', projectPath)
      await useRepoCypress(projectPath)

      await runCommandInProject('yarn ng e2e --watch false', projectPath)
    })
  }
})
