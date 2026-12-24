/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import $Commands from '../../../src/cypress/commands'

// The built-in commands need a whole driver to register, and none of them matter here
vi.mock('../../../src/cy/commands', () => {
  return { allCommands: {} }
})

vi.mock('../../../src/cy/net-stubbing', () => {
  return { addCommand: () => {} }
})

describe('cypress/commands', () => {
  // The spec iframe has its own Error, whose stack starts in the user's spec
  class SpecWindowError extends Error {
    constructor (message: string) {
      super(message)
      this.stack = `Error: ${message}\n    at eval (webpack:///./cypress/support/commands.ts:3:17)`
    }
  }

  beforeEach(() => {
    vi.stubGlobal('cy', {
      state: (key: string) => key === 'specWindow' ? { Error: SpecWindowError } : undefined,
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('points a rejected command at the user\'s spec and keeps the Cypress stack apart', () => {
    const cy: any = { addCommand: vi.fn(), driver: { commands: [] } }
    const Cypress: any = {}
    const Commands: any = $Commands.create(Cypress, cy, vi.fn(), vi.fn())

    let error: any

    try {
      Commands.add('addCommand', () => {})
    } catch (err) {
      error = err
    }

    expect(error.message).toContain('cannot create a new command named `addCommand`')
    expect(error.stack).toContain('webpack:///./cypress/support/commands.ts:3:17')
    expect(error.stack).not.toContain('add command stack')
    expect(error.appendToStack.title).toBe('From Cypress Internals')
    expect(error.appendToStack.content).toContain('internalError')
  })
})
