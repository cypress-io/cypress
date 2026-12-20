import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
import fs from 'fs'
import { CypressCTWebpackPlugin } from '../src/CypressCTWebpackPlugin'

type SpecWithRelativeRoot = Cypress.Spec & { specFileExtension: string, relativeToCommonRoot: string }

const spec = (fileName: string): SpecWithRelativeRoot => {
  return {
    name: `src/components/${fileName}.cy.tsx`,
    relative: `src/components/${fileName}.cy.tsx`,
    absolute: `/Users/janelane/app/src/components/${fileName}.cy.tsx`,
    baseName: `${fileName}.cy.tsx`,
    fileName,
    specFileExtension: '.cy.tsx',
    fileExtension: '.tsx',
    specType: 'component',
    relativeToCommonRoot: `${fileName}.cy.tsx`,
  }
}

// Copies `value` through JSON, so `{ id: undefined, name: 'Button' }` becomes a new
// `{ name: 'Button' }`. That is how specs cross the config process's IPC channel,
// so each event carries fresh objects even when the list is unchanged.
const overIpc = <T>(value: T): T => JSON.parse(JSON.stringify(value))

const createPlugin = (
  files: Cypress.Spec[],
  { watching, inputFileSystemHasUtimes = true }: { watching?: { invalidate: () => void }, inputFileSystemHasUtimes?: boolean } = {},
) => {
  const devServerEvents = new EventEmitter()
  const utimes = vi.fn((_path: string, _atime: Date, _mtime: Date, callback: (err?: Error) => void) => callback())
  let onCompilation!: (compilation: object) => void

  const plugin = new CypressCTWebpackPlugin({
    files,
    projectRoot: '/Users/janelane/app',
    supportFile: false,
    devServerEvents,
    webpack: Object.assign(() => {}, {
      NormalModule: {
        getCompilationHooks: () => ({ loader: { tap: vi.fn() } }),
      },
    }),
    indexHtmlFile: 'cypress/support/component-index.html',
  })

  plugin.apply({
    watching,
    hooks: {
      beforeCompile: { tapAsync: vi.fn() },
      compilation: { tap: (_name: string, cb: typeof onCompilation) => onCompilation = cb },
      done: { tap: vi.fn() },
    },
  })

  const inputFileSystem = inputFileSystemHasUtimes ? { utimes } : {}

  onCompilation({ inputFileSystem })

  const changeSpecs = (specs: Cypress.Spec[]) => {
    devServerEvents.emit('dev-server:specs:changed', { specs: overIpc(specs) })
  }

  return { changeSpecs, utimes, inputFileSystem }
}

describe('CypressCTWebpackPlugin onSpecsChange', () => {
  const button = spec('Button')
  const modal = spec('Modal')
  const tooltip = spec('Tooltip')

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('skips the recompile when the same specs arrive as new objects', () => {
    const { changeSpecs, utimes } = createPlugin(overIpc([button, modal]))

    changeSpecs([button, modal])

    expect(utimes).not.toHaveBeenCalled()
  })

  it('skips the recompile when the list matches the one from the previous change', () => {
    const { changeSpecs, utimes } = createPlugin(overIpc([button]))

    changeSpecs([button, modal])
    changeSpecs([button, modal])

    expect(utimes).toHaveBeenCalledTimes(1)
  })

  it.each([
    { title: 'reordered', specs: [modal, button] },
    { title: 'added', specs: [button, modal, tooltip] },
    { title: 'removed', specs: [button] },
    { title: 'replaced', specs: [button, tooltip] },
  ])('recompiles when specs are $title', ({ specs }) => {
    const { changeSpecs, utimes } = createPlugin(overIpc([button, modal]))

    changeSpecs(specs)

    expect(utimes).toHaveBeenCalledOnce()
    expect(utimes).toHaveBeenCalledWith('/Users/janelane/app/cypress/support/component-index.html', expect.any(Date), expect.any(Date), expect.any(Function))
  })

  it('calls utimes with the input file system as `this`', () => {
    const { changeSpecs, utimes, inputFileSystem } = createPlugin(overIpc([button]))

    changeSpecs([button, modal])

    expect(utimes).toHaveBeenCalledOnce()
    expect(utimes.mock.contexts[0]).toBe(inputFileSystem)
  })

  it('touches the component index through fs when the input file system has no utimes', () => {
    const fsUtimes = vi.spyOn(fs.promises, 'utimes').mockResolvedValue()
    const { changeSpecs, utimes } = createPlugin(overIpc([button]), { inputFileSystemHasUtimes: false })

    changeSpecs([button, modal])

    expect(utimes).not.toHaveBeenCalled()
    expect(fsUtimes).toHaveBeenCalledOnce()
    expect(fsUtimes).toHaveBeenCalledWith('/Users/janelane/app/cypress/support/component-index.html', expect.any(Date), expect.any(Date))
  })

  it('recompiles when a field of a spec changes', () => {
    const { changeSpecs, utimes } = createPlugin(overIpc([button]))

    changeSpecs([{ ...button, relativeToCommonRoot: 'components/Button.cy.tsx' }])

    expect(utimes).toHaveBeenCalledOnce()
  })

  it('invalidates the watcher instead of touching the component index when webpack is watching', () => {
    const watching = { invalidate: vi.fn() }
    const { changeSpecs, utimes } = createPlugin(overIpc([button]), { watching })

    changeSpecs([button, modal])

    expect(watching.invalidate).toHaveBeenCalledOnce()
    expect(utimes).not.toHaveBeenCalled()
  })

  it('leaves the watcher alone when the same specs arrive as new objects', () => {
    const watching = { invalidate: vi.fn() }
    const { changeSpecs } = createPlugin(overIpc([button, modal]), { watching })

    changeSpecs([button, modal])

    expect(watching.invalidate).not.toHaveBeenCalled()
  })
})
