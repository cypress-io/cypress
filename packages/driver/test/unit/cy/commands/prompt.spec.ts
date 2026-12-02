/**
 * @vitest-environment jsdom
 */
import { vi, describe, it, expect, beforeEach } from 'vitest'

const runtime = vi.hoisted(() => {
  return {
    loaded: false,
    init: vi.fn(),
    loadRemote: vi.fn(),
  }
})

vi.mock('@module-federation/runtime', () => {
  runtime.loaded = true

  return {
    init: runtime.init,
    loadRemote: runtime.loadRemote,
  }
})

describe('cy.prompt', () => {
  const steps = ['Click the "click me" button']

  let Cypress
  let cy
  let commands

  const registerPrompt = async () => {
    const { default: addPrompt } = await import('../../../../src/cy/commands/prompt')

    addPrompt({ addAll: (added) => commands = added } as any, Cypress, cy)
  }

  beforeEach(() => {
    vi.resetModules()
    runtime.loaded = false
    runtime.init.mockReset()
    runtime.loadRemote.mockReset()

    Cypress = {
      backend: vi.fn(),
      // Skips wiring listeners on primaryOriginCommunicator, which these tests don't cover
      isCrossOriginSpecBridge: true,
    }

    cy = {
      state: vi.fn(),
      wrap: (promise: Promise<unknown>) => promise,
    }
  })

  it('does not load the module federation runtime when the prompt bundle is not ready', async () => {
    Cypress.backend.mockResolvedValue({ success: false })

    await registerPrompt()

    expect(runtime.loaded).toBe(false)
    await expect(commands.prompt(steps)).rejects.toThrow('Failed to download `cy.prompt` Cloud code')
    expect(runtime.loaded).toBe(false)
  })

  it('loads the module federation runtime and the remote once the prompt bundle is ready', async () => {
    const cyPrompt = vi.fn().mockReturnValue('prompt result')
    const createCyPrompt = vi.fn().mockResolvedValue(cyPrompt)

    Cypress.backend.mockResolvedValue({ success: true })
    runtime.loadRemote.mockResolvedValue({ default: { createCyPrompt } })

    await registerPrompt()

    await expect(commands.prompt(steps)).resolves.toBe('prompt result')

    expect(Cypress.backend).toHaveBeenCalledWith('wait:for:prompt:ready')
    expect(runtime.init).toHaveBeenCalledWith({
      remotes: [{
        alias: 'cy-prompt',
        type: 'module',
        name: 'cy-prompt',
        entryGlobalName: 'cy-prompt',
        entry: '/__cypress-cy-prompt/driver/cy-prompt.js',
        shareScope: 'default',
      }],
      name: 'driver',
    })

    expect(runtime.loadRemote).toHaveBeenCalledWith('cy-prompt')
    expect(cyPrompt).toHaveBeenCalledWith(expect.objectContaining({ steps }))
  })

  it('asks for a refresh when the module federation runtime fails to load', async () => {
    Cypress.backend.mockResolvedValue({ success: true })
    vi.doMock('@module-federation/runtime', () => {
      throw new Error('Loading chunk module-federation-runtime failed.')
    })

    await registerPrompt()

    await expect(commands.prompt(steps)).rejects.toThrow('refresh')
    vi.doUnmock('@module-federation/runtime')
  })
})
