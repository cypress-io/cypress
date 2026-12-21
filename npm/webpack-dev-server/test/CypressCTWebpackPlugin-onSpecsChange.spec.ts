import { describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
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

const createPlugin = (files: Cypress.Spec[]) => {
  const devServerEvents = new EventEmitter()
  const watching = { invalidate: vi.fn() }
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

  onCompilation({})

  const changeSpecs = (specs: Cypress.Spec[]) => {
    devServerEvents.emit('dev-server:specs:changed', { specs: overIpc(specs) })
  }

  return { changeSpecs, invalidate: watching.invalidate }
}

describe('CypressCTWebpackPlugin onSpecsChange', () => {
  const button = spec('Button')
  const modal = spec('Modal')
  const tooltip = spec('Tooltip')

  it('skips the recompile when the same specs arrive as new objects', () => {
    const { changeSpecs, invalidate } = createPlugin(overIpc([button, modal]))

    changeSpecs([button, modal])

    expect(invalidate).not.toHaveBeenCalled()
  })

  it('skips the recompile when the list matches the one from the previous change', () => {
    const { changeSpecs, invalidate } = createPlugin(overIpc([button]))

    changeSpecs([button, modal])
    changeSpecs([button, modal])

    expect(invalidate).toHaveBeenCalledOnce()
  })

  it.each([
    { title: 'reordered', specs: [modal, button] },
    { title: 'added', specs: [button, modal, tooltip] },
    { title: 'removed', specs: [button] },
    { title: 'replaced', specs: [button, tooltip] },
  ])('recompiles when specs are $title', ({ specs }) => {
    const { changeSpecs, invalidate } = createPlugin(overIpc([button, modal]))

    changeSpecs(specs)

    expect(invalidate).toHaveBeenCalledOnce()
  })

  it('recompiles when a field of a spec changes', () => {
    const { changeSpecs, invalidate } = createPlugin(overIpc([button]))

    changeSpecs([{ ...button, relativeToCommonRoot: 'components/Button.cy.tsx' }])

    expect(invalidate).toHaveBeenCalledOnce()
  })
})
