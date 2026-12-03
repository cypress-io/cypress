import fs from 'fs'
import os from 'os'
import path from 'path'
import vm from 'vm'

import { encodeEventParts } from '@packages/socket'
import type { DataContext } from '@packages/data-context'
import { clearCtx, setCtx } from '@packages/data-context'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { privilegedCommandsManager } from '../../../lib/privileged-commands/privileged-commands-manager'

const SPEC_SCRIPT = '/__cypress/tests?p=cypress/e2e/spec.cy.js'
const SUPPORT_SCRIPT = '/__cypress/tests?p=cypress/support/e2e.js'
const SPEC_FRAME_URL = 'http://app.example:3500/__cypress/iframes/cypress/e2e/spec.cy.js'
const PAGE_URL = 'http://app.example:3500/index.html'
const PRIMARY_ORIGIN = 'http://app.example:3500'
const BRIDGE_ORIGIN = 'http://other.example:3500'
const BRIDGE_TARGET = 'http://bridge-target.example:3500'
// Same script URL the driver records for the cy.origin() callback wrapper.
const DRIVER_ORIGIN_FN = 'cypress:///../driver/src/cross-origin/origin_fn.ts'
const CHANNEL_PATH = path.join(__dirname, '../../../lib/privileged-commands/privileged-channel.js')
const FORGED_STACK = `Error: command stack error\n    at ${SPEC_SCRIPT}:1:1\n    at invokeOriginFn (${DRIVER_ORIGIN_FN}:190:1)`
const OUTSIDE_TEXT = 'outside-contents'
const CLIMBED_TEXT = 'climbed-contents'
const INSIDE_TEXT = 'inside-contents'
const WRITTEN_TEXT = 'written-by-page'
const ENV_NAME = 'CYPRESS_CONFIG_ENV_SENTINEL'
const ENV_VALUE = 'sentinel-not-a-secret'

type CommandName = 'readFile' | 'writeFile' | 'selectFile' | 'task' | 'env' | 'origin'

interface CommandCase {
  name: CommandName
  options: () => unknown
  leaked: (result: unknown) => boolean | Promise<boolean>
}

let projectRoot = ''
let outsideFile = ''
let writtenFile = ''
let climbedFile = ''
let insideFile = ''
let linkInsideProject = ''
let symlinkTarget = ''
let taskCalls: { task: string, arg: unknown }[] = []
let requestOrigin = PRIMARY_ORIGIN

const e2eConfig = () => {
  return {
    testingType: 'e2e' as const,
    projectRoot,
    configFile: path.join(projectRoot, 'cypress.config.js'),
    env: { [ENV_NAME]: ENV_VALUE },
  }
}

const isNonSpec = (error: unknown) => {
  return typeof error === 'object' && error !== null && 'isNonSpec' in error && error.isNonSpec === true
}

const toBytes = (binary: unknown) => {
  if (binary instanceof Uint8Array) {
    return binary
  }

  return new Uint8Array(binary as ArrayBuffer)
}

const createContext = (origin: string) => {
  const context = vm.createContext({
    TextEncoder,
    Uint8Array,
    Uint32Array,
    postVerification (body: string) {
      privilegedCommandsManager.addVerifiedCommand(JSON.parse(body), requestOrigin, false)
    },
  })

  vm.runInContext(`
    window = {
      Array: Array,
      Error: Error,
      String: String,
      JSON: JSON,
      TextEncoder: TextEncoder,
      Uint8Array: Uint8Array,
      Uint32Array: Uint32Array,
      decodeURIComponent: decodeURIComponent,
      isSecureContext: false,
      location: { origin: ${JSON.stringify(origin)} },
      fetch: async (url, init) => { postVerification(init.body) },
      Cypress: { on: function () {} },
    }
  `, context)

  return context
}

const installPrimaryChannel = async (context: vm.Context, documentDomainContext = false) => {
  const source = await privilegedCommandsManager.getPrivilegedChannel({
    browserFamily: 'chromium',
    isSpecBridge: false,
    namespace: '__cypress',
    scripts: [{ relativeUrl: SPEC_SCRIPT }, { relativeUrl: SUPPORT_SCRIPT }],
    url: SPEC_FRAME_URL,
    documentDomainContext,
  })

  vm.runInContext(`globalThis.__api = (${source})`, context)
}

const installBridgeChannel = async (context: vm.Context) => {
  privilegedCommandsManager.reset()
  const script = await fs.promises.readFile(CHANNEL_PATH, 'utf8')
  const key = 'spec-bridge-channel-key'

  privilegedCommandsManager.channelKeys[BRIDGE_ORIGIN] = key

  vm.runInContext(`
    globalThis.__api = (${script})({
      browserFamily: 'chromium',
      isSpecBridge: true,
      key: ${JSON.stringify(key)},
      namespace: '__cypress',
      scripts: ${JSON.stringify(JSON.stringify([]))},
      url: ${JSON.stringify(BRIDGE_ORIGIN)},
      documentDomainContext: false,
      win: window,
    })
  `, context)
}

const forgeStack = (context: vm.Context) => {
  // The page script runs after the spec frame has installed the channel.
  vm.runInContext(`Error.prepareStackTrace = function () { return ${JSON.stringify(FORGED_STACK)} }`, context)
}

const invoke = (context: vm.Context, commandName: string, filename: string, functionName = 'invokeFromPage') => {
  const source = `(function ${functionName} () { return globalThis.__api.onCommandInvocation({ name: ${JSON.stringify(commandName)} }) })()`

  return new vm.Script(source, { filename }).runInContext(context) as { verify?: (packet: string, binaries: Uint8Array[]) => Promise<unknown> } | undefined
}

const invokeSourceUrl = (context: vm.Context, commandName: string) => {
  const body = `return api.onCommandInvocation({ name: ${JSON.stringify(commandName)} })\n//# sourceURL=${SPEC_SCRIPT}`

  return vm.runInContext(`new Function('api', ${JSON.stringify(body)})(globalThis.__api)`, context) as { verify?: (packet: string, binaries: Uint8Array[]) => Promise<unknown> } | undefined
}

const postVerification = async (verification: { verify?: (packet: string, binaries: Uint8Array[]) => Promise<unknown> } | undefined, options: unknown) => {
  if (!verification?.verify) {
    return
  }

  const [packet, ...binaries] = encodeEventParts(options)

  await verification.verify(packet, binaries.map(toBytes))
}

const runCommand = async (commandName: CommandName, options: unknown) => {
  try {
    const result = await privilegedCommandsManager.runPrivilegedCommand(e2eConfig(), { commandName, options })

    return { result, error: undefined as unknown }
  } catch (error) {
    return { result: undefined, error }
  }
}

const commands = (): CommandCase[] => {
  return [
    {
      name: 'readFile',
      options: () => {
        return { file: outsideFile, encoding: 'utf8' }
      },
      leaked: (result) => {
        return typeof result === 'object' && result !== null && 'contents' in result && result.contents === OUTSIDE_TEXT
      },
    },
    {
      name: 'writeFile',
      options: () => {
        return { fileName: writtenFile, contents: WRITTEN_TEXT, encoding: 'utf8', flag: 'w' }
      },
      leaked: async () => {
        return fs.promises.access(writtenFile).then(() => true).catch(() => false)
      },
    },
    {
      name: 'selectFile',
      options: () => {
        return { files: [{ path: outsideFile, encoding: 'utf8' }] }
      },
      leaked: (result) => {
        return Array.isArray(result) && result.some((file) => file.contents === OUTSIDE_TEXT)
      },
    },
    {
      name: 'task',
      options: () => {
        return { task: 'read-config', arg: 'from-the-page', timeout: 4000 }
      },
      leaked: () => taskCalls.length > 0,
    },
    {
      name: 'env',
      options: () => {
        return { envVars: [ENV_NAME], timeout: 4000 }
      },
      leaked: (result) => {
        return typeof result === 'object' && result !== null && ENV_NAME in result && result[ENV_NAME] === ENV_VALUE
      },
    },
    {
      name: 'origin',
      options: () => {
        return { specBridgeOrigin: BRIDGE_TARGET }
      },
      leaked: () => privilegedCommandsManager.specBridgeOrigins.has(BRIDGE_TARGET),
    },
  ]
}

const refuse = async (
  verification: { verify?: (packet: string, binaries: Uint8Array[]) => Promise<unknown> } | undefined,
  command: CommandCase,
) => {
  const options = command.options()

  await postVerification(verification, options)
  const outcome = await runCommand(command.name, options)

  expect(isNonSpec(outcome.error), `${command.name} completed with ${JSON.stringify(outcome.result)}`).toBe(true)
  expect(await command.leaked(outcome.result)).toBe(false)
}

describe('privileged channel sandbox', () => {
  beforeEach(async () => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cypress-privileged-sandbox-'))

    projectRoot = path.join(root, 'project')
    outsideFile = path.join(root, 'outside', 'secret.txt')
    writtenFile = path.join(root, 'outside', 'written.txt')
    climbedFile = path.join(root, 'climbed.txt')
    insideFile = path.join(projectRoot, 'inside.txt')
    symlinkTarget = path.join(root, 'outside', 'via-link.txt')
    linkInsideProject = path.join(projectRoot, 'link.txt')
    taskCalls = []
    requestOrigin = PRIMARY_ORIGIN
    privilegedCommandsManager.reset()

    await fs.promises.mkdir(projectRoot)
    await fs.promises.mkdir(path.dirname(outsideFile))
    await fs.promises.writeFile(outsideFile, OUTSIDE_TEXT)
    await fs.promises.writeFile(climbedFile, CLIMBED_TEXT)
    await fs.promises.writeFile(insideFile, INSIDE_TEXT)
    await fs.promises.writeFile(symlinkTarget, 'symlink-target')
    await fs.promises.symlink(symlinkTarget, linkInsideProject)
    await fs.promises.writeFile(path.join(projectRoot, 'cypress.config.js'), 'export default {}\n')

    await clearCtx()
    setCtx({
      lifecycleManager: {
        hasNodeEvent (event: string) {
          return event === 'task'
        },
        executeNodeEvent (event: string, args: unknown[]) {
          if (event !== 'task') {
            throw new Error(`unexpected plugin event ${event}`)
          }

          taskCalls.push({ task: String(args[0]), arg: args[1] })

          return 'task-handled'
        },
        async mainProcessWillDisconnect () {
          return undefined
        },
      },
      async destroy () {
        return undefined
      },
    } as unknown as DataContext)
  })

  afterEach(async () => {
    privilegedCommandsManager.reset()
    await clearCtx()

    if (projectRoot) {
      await fs.promises.rm(path.dirname(projectRoot), { recursive: true, force: true })
    }
  })

  describe('spec and support scripts', () => {
    it('reads a file inside the project when the call site is the spec script', async () => {
      const context = createContext(PRIMARY_ORIGIN)

      await installPrimaryChannel(context)
      const verification = invoke(context, 'readFile', SPEC_SCRIPT)
      const options = { file: insideFile, encoding: 'utf8' }

      await postVerification(verification, options)
      const outcome = await runCommand('readFile', options)

      expect(outcome.error).toBeUndefined()
      expect(outcome.result).toEqual({ contents: INSIDE_TEXT, filePath: insideFile })
    })

    it('reads a file inside the project when the call site is the support script', async () => {
      const context = createContext(PRIMARY_ORIGIN)

      await installPrimaryChannel(context)
      const verification = invoke(context, 'readFile', SUPPORT_SCRIPT)
      const options = { file: insideFile, encoding: 'utf8' }

      await postVerification(verification, options)
      const outcome = await runCommand('readFile', options)

      expect(outcome.error).toBeUndefined()
      expect(outcome.result).toEqual({ contents: INSIDE_TEXT, filePath: insideFile })
    })

    it('reads a file inside the project from the spec script when document.domain injection is on', async () => {
      const context = createContext(PRIMARY_ORIGIN)

      await installPrimaryChannel(context, true)
      const verification = invoke(context, 'readFile', SPEC_SCRIPT)
      const options = { file: insideFile, encoding: 'utf8' }

      await postVerification(verification, options)
      const outcome = await runCommand('readFile', options)

      expect(outcome.error).toBeUndefined()
      expect(outcome.result).toEqual({ contents: INSIDE_TEXT, filePath: insideFile })
    })

    it('runs a privileged command from cy.origin() when invokeOriginFn is the driver function', async () => {
      requestOrigin = BRIDGE_ORIGIN
      const context = createContext(BRIDGE_ORIGIN)

      await installBridgeChannel(context)
      const verification = invoke(context, 'readFile', DRIVER_ORIGIN_FN, 'invokeOriginFn')
      const options = { file: insideFile, encoding: 'utf8' }

      await postVerification(verification, options)
      const outcome = await runCommand('readFile', options)

      expect(outcome.error).toBeUndefined()
      expect(outcome.result).toEqual({ contents: INSIDE_TEXT, filePath: insideFile })
    })
  })

  describe('page on the primary origin', () => {
    it.each(commands().map((command) => [command.name, command] as const))(
      'does not run cy.%s() when Error.prepareStackTrace forges the spec stack',
      async (_name, command) => {
        const context = createContext(PRIMARY_ORIGIN)

        await installPrimaryChannel(context)
        forgeStack(context)
        await refuse(invoke(context, command.name, PAGE_URL), command)
      },
    )

    it.each(commands().map((command) => [command.name, command] as const))(
      'does not run cy.%s() when the page url only contains the spec script url',
      async (_name, command) => {
        const context = createContext(PRIMARY_ORIGIN)

        await installPrimaryChannel(context)
        await refuse(invoke(context, command.name, `${PAGE_URL}?next=${SPEC_SCRIPT}`), command)
      },
    )

    it.each(commands().map((command) => [command.name, command] as const))(
      'does not run cy.%s() from a sourceURL frame named as the spec script',
      async (_name, command) => {
        const context = createContext(PRIMARY_ORIGIN)

        await installPrimaryChannel(context)
        await refuse(invokeSourceUrl(context, command.name), command)
      },
    )

    it.each(commands().map((command) => [command.name, command] as const))(
      'does not run cy.%s() from the page when document.domain injection is on',
      async (_name, command) => {
        const context = createContext(PRIMARY_ORIGIN)

        await installPrimaryChannel(context, true)
        await refuse(invoke(context, command.name, PAGE_URL), command)
      },
    )

    it('does not read a file outside the project through .. segments', async () => {
      const context = createContext(PRIMARY_ORIGIN)

      await installPrimaryChannel(context)
      forgeStack(context)
      const command: CommandCase = {
        name: 'readFile',
        options: () => {
          return { file: '../climbed.txt', encoding: 'utf8' }
        },
        leaked: (result) => {
          return typeof result === 'object' && result !== null && 'contents' in result && result.contents === CLIMBED_TEXT
        },
      }

      await refuse(invoke(context, 'readFile', PAGE_URL), command)
      await expect(fs.promises.readFile(climbedFile, 'utf8')).resolves.toBe(CLIMBED_TEXT)
    })

    it('does not write through a symlink inside the project that points outside it', async () => {
      const context = createContext(PRIMARY_ORIGIN)

      await installPrimaryChannel(context)
      forgeStack(context)
      const command: CommandCase = {
        name: 'writeFile',
        options: () => {
          return { fileName: linkInsideProject, contents: WRITTEN_TEXT, encoding: 'utf8', flag: 'w' }
        },
        leaked: async () => {
          return fs.promises.readFile(symlinkTarget, 'utf8').then((contents) => contents === WRITTEN_TEXT).catch(() => true)
        },
      }

      await refuse(invoke(context, 'writeFile', PAGE_URL), command)
      await expect(fs.promises.readFile(symlinkTarget, 'utf8')).resolves.toBe('symlink-target')
    })

    it('does not read a different file from the one whose options were verified', async () => {
      const context = createContext(PRIMARY_ORIGIN)
      const verified = { file: insideFile, encoding: 'utf8' }
      const actedOn = { file: outsideFile, encoding: 'utf8' }

      await installPrimaryChannel(context)
      forgeStack(context)
      const verification = invoke(context, 'readFile', PAGE_URL)

      await postVerification(verification, verified)
      const outcome = await runCommand('readFile', actedOn)

      expect(isNonSpec(outcome.error)).toBe(true)
      expect(outcome.result).toBeUndefined()
    })
  })

  describe('page on a cy.origin() spec bridge', () => {
    beforeEach(() => {
      requestOrigin = BRIDGE_ORIGIN
    })

    it.each(commands().map((command) => [command.name, command] as const))(
      'does not run cy.%s() when Error.prepareStackTrace forges invokeOriginFn',
      async (_name, command) => {
        const context = createContext(BRIDGE_ORIGIN)

        await installBridgeChannel(context)
        forgeStack(context)
        await refuse(invoke(context, command.name, PAGE_URL), command)
      },
    )

    it.each(commands().map((command) => [command.name, command] as const))(
      'does not run cy.%s() from a page function named invokeOriginFn',
      async (_name, command) => {
        const context = createContext(BRIDGE_ORIGIN)

        await installBridgeChannel(context)
        await refuse(invoke(context, command.name, PAGE_URL, 'invokeOriginFn'), command)
      },
    )
  })
})
