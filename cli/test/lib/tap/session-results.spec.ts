import { describe, expect, it } from 'vitest'
import type { ClearResult, PinnedView, PinResult, ResolveSelectorResult, TapCommandResult, TapReporterSpecView, TapReporterView } from '@packages/cypress-sessions'

import { withUnreadable, isCommandResult, isPinResult, isReporterSpecView, isReporterView, isResolveSelectorResult, readRunState } from '../../../lib/tap/session-results'
import type { TapRunState } from '../../../lib/tap/types'

const pinned: PinnedView = {
  test: 'r3',
  at: { index: 2, total: 2, name: 'after' },
  hookName: 'before each',
  command: { id: '1', name: 'task', message: 'db:seed', state: 'passed', type: 'parent', hookId: 'h2' },
}

describe('lib/tap/session-results', () => {
  describe('readRunState', () => {
    const finished: TapRunState = {
      spec: 'cypress/e2e/login.cy.ts',
      totalSpecs: 3,
      state: 'failed',
      startedAt: '2026-07-29T10:15:00.000Z',
      totalTests: 4,
      results: { passed: 3, failed: 1, pending: 0, skipped: 0 },
      error: 'Error: Webpack Compilation Error',
      pinned,
    }

    it('reads every field the contract lists', () => {
      expect(readRunState(finished)).toEqual({ runState: finished, unreadable: {} })
    })

    it.each<[string, TapRunState]>([
      ['before a spec is selected', { spec: null, totalSpecs: 3 }],
      ['while the spec is building', { spec: 'cypress/e2e/login.cy.ts', totalSpecs: 3, state: 'loading', startedAt: null }],
    ])('reads the state sent %s', (_when, runState) => {
      expect(readRunState(runState)).toEqual({ runState, unreadable: {} })
    })

    it('keeps a state this CLI does not know', () => {
      expect(readRunState({ ...finished, state: 'paused' }).runState.state).toBe('paused')
    })

    it('reads the counts a session sent without the others', () => {
      const partial: TapRunState = { ...finished, results: { passed: 3, failed: 1 } }

      expect(readRunState(partial)).toEqual({ runState: partial, unreadable: {} })
    })

    it.each<[keyof TapRunState, unknown]>([
      ['totalSpecs', '3'],
      ['startedAt', 1785320100000],
      ['totalTests', null],
      ['results', { passed: '3', failed: 1 }],
      ['results', { ok: 3 }],
      ['results', [3, 1]],
      ['error', { message: 'Webpack Compilation Error' }],
      ['pinned', { test: 'r3', row: 1 }],
      ['pinned', { ...pinned, command: { name: 'task' } }],
      ['pinned', { ...pinned, at: { index: 2 } }],
    ])('sets aside a %s of another shape and reads the rest', (name, field) => {
      const { [name]: _replaced, ...rest } = finished

      expect(readRunState({ ...finished, [name]: field })).toEqual({ runState: rest, unreadable: { [name]: field } })
    })

    it.each([
      ['nothing', null],
      ['a list', [finished]],
      ['text', 'passed'],
      ['no spec', { state: 'passed' }],
      ['a spec that is not a path', { ...finished, spec: { relative: 'cypress/e2e/login.cy.ts' } }],
      ['a state that is not a name', { ...finished, state: 2 }],
    ])('rejects %s with PROTOCOL_MISMATCH', (_what, value) => {
      expect(() => readRunState(value)).toThrow(expect.objectContaining({ code: 'PROTOCOL_MISMATCH' }))
    })
  })

  describe('withUnreadable', () => {
    const result: { status: string, error?: string, startedAt?: string | null } = { status: 'failed' }
    const error = { message: 'Webpack Compilation Error' }

    it('adds the fields as they were sent for --json', () => {
      expect(withUnreadable(result, { error, totalTests: '4' }, true)).toEqual({ status: 'failed', error, totalTests: '4' })
    })

    it('says there was an error it cannot read, and leaves other fields out, otherwise', () => {
      expect(withUnreadable(result, { error, totalTests: '4' }, false)).toEqual({ status: 'failed', error: expect.stringContaining('cypress tap status --json') })
    })

    it('shows a start time sent as milliseconds, and leaves it as sent for --json', () => {
      expect(withUnreadable(result, { startedAt: 1765380601204 }, false)).toEqual({ status: 'failed', startedAt: '2025-12-10T15:30:01.204Z' })
      expect(withUnreadable(result, { startedAt: 1765380601204 }, true)).toEqual({ status: 'failed', startedAt: 1765380601204 })
    })

    it.each([[{}], [{ error: null }], [{ totalTests: '4' }], [{ startedAt: 8.64e15 + 1 }], [{ startedAt: { ms: 1765380601204 } }]])('leaves the result alone when %j holds no error or start time it can show', (unreadable) => {
      expect(withUnreadable(result, unreadable, false)).toEqual(result)
    })
  })

  describe('isResolveSelectorResult', () => {
    it('accepts a match with no unique selector beside one that has it', () => {
      const result: ResolveSelectorResult = { selectors: [{ index: 0, selector: '#save' }, { index: 1, selector: null }] }

      expect(isResolveSelectorResult(result)).toBe(true)
    })

    it.each([
      ['no list', {}],
      ['a bare selector', { selectors: ['#save'] }],
      ['a match without its index', { selectors: [{ selector: '#save' }] }],
      ['a match without its selector', { selectors: [{ index: 0 }] }],
    ])('rejects %s', (_what, result) => {
      expect(isResolveSelectorResult(result)).toBe(false)
    })
  })

  describe('isReporterView', () => {
    const view: TapReporterView = {
      test: { id: 'r8', title: 'logs in', fullTitle: 'Login > logs in', state: 'failed' },
      hooks: [{ hookId: 'r8', hookName: 'test body' }],
      sessions: [{ name: 'admin-user', status: 'restored' }],
      agents: [{ type: 'spy-1' }],
      routes: [{ method: 'GET', url: '**/comments/*' }],
      commands: [{ id: '1', name: 'visit', message: '/login' }],
      error: { name: 'AssertionError', message: 'Timed out retrying' },
    }

    it('accepts a failed test, and one that never ran', () => {
      const { error: _error, ...passed } = view

      expect(isReporterView(view)).toBe(true)
      expect(isReporterView({ ...passed, hooks: [], sessions: [], agents: [], routes: [], commands: [] })).toBe(true)
    })

    it.each<[keyof TapReporterView, unknown]>([
      ['test', { ...view.test, id: 8 }],
      ['test', { ...view.test, title: undefined }],
      ['test', { ...view.test, fullTitle: undefined }],
      ['test', { ...view.test, state: 'retried' }],
      ['hooks', [{ hookName: 'test body' }]],
      ['hooks', [{ hookId: 'r8', hookName: 8 }]],
      ['sessions', [{ id: 'admin-user' }]],
      ['agents', undefined],
      ['routes', ['**/comments/*']],
      ['commands', [{ name: 'visit' }]],
      ['error', 'Timed out retrying'],
    ])('rejects a view whose %s is %j', (name, field) => {
      expect(isReporterView({ ...view, [name]: field })).toBe(false)
    })
  })

  describe('isReporterSpecView', () => {
    const test = { id: 'r2', title: 'logs in', state: 'passed' } as const
    const view: TapReporterSpecView = {
      spec: 'cypress/e2e/login.cy.ts',
      stats: { passed: 2, failed: 0, pending: 0, skipped: 0 },
      tests: [test],
      suites: [{ title: 'Login', tests: [{ ...test, id: 'r4', attempts: [{ attempt: 1, state: 'failed' }, { attempt: 2, state: 'passed' }] }] }],
    }

    it('accepts root tests beside suites, with and without retries', () => {
      expect(isReporterSpecView(view)).toBe(true)
    })

    it.each<[keyof TapReporterSpecView, unknown]>([
      ['stats', { total: 2 }],
      ['stats', { passed: '2', failed: 0 }],
      ['tests', [{ ...test, id: undefined }]],
      ['tests', [{ ...test, title: undefined }]],
      ['tests', [{ ...test, state: 'retried' }]],
      ['tests', [{ ...test, attempts: 2 }]],
      ['tests', [{ ...test, attempts: [{ state: 'passed' }] }]],
      ['tests', [{ ...test, attempts: [{ attempt: 1, state: 'retried' }] }]],
      ['suites', [{ tests: [test] }]],
      ['suites', [{ title: 'Login', tests: ['r2'] }]],
    ])('rejects a view whose %s is %j', (name, field) => {
      expect(isReporterSpecView({ ...view, [name]: field })).toBe(false)
    })
  })

  describe('isCommandResult', () => {
    const result: TapCommandResult = {
      id: '3',
      name: 'get',
      message: '#user',
      hook: { hookId: 'r2', hookName: 'test body' },
      snapshots: [{ index: 1, name: 'before' }],
      consoleProps: { name: 'get', type: 'command', props: { Selector: '#user' } },
    }

    it('accepts a command with and without console properties', () => {
      const { consoleProps: _consoleProps, ...bare } = result

      expect(isCommandResult(result)).toBe(true)
      expect(isCommandResult(bare)).toBe(true)
    })

    it.each<[keyof TapCommandResult, unknown]>([
      ['hook', undefined],
      ['hook', { hookId: 2 }],
      ['hook', { hookId: 'r2', hookName: 2 }],
      ['snapshots', [{ name: 'before' }]],
      ['consoleProps', 'Selector: #user'],
    ])('rejects a command whose %s is %j', (name, field) => {
      expect(isCommandResult({ ...result, [name]: field })).toBe(false)
    })
  })

  describe('isPinResult', () => {
    it.each<[string, PinResult | ClearResult]>([
      ['a pin', { pinned }],
      ['a released pin', { cleared: true }],
      ['a clear that let nothing go', { cleared: false }],
    ])('accepts %s', (_what, result) => {
      expect(isPinResult(result)).toBe(true)
    })

    it.each([
      ['a pin of another shape', { pinned: { test: 'r3' } }],
      ['a clear beside a pin of another shape', { cleared: true, pinned: { test: 'r3' } }],
      ['a pinned row whose message is not text', { pinned: { ...pinned, command: { ...pinned.command, message: 7 } } }],
      ['a pinned row whose aliases are not a list', { pinned: { ...pinned, command: { ...pinned.command, aliases: 'user' } } }],
      ['a pinned row whose hook name is not text', { pinned: { ...pinned, hookName: 7 } }],
      ['a clear that does not say whether it worked', { cleared: 'yes' }],
      ['text', 'ok'],
    ])('rejects %s', (_what, result) => {
      expect(isPinResult(result)).toBe(false)
    })
  })
})
