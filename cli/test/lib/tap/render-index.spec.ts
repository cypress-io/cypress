import { describe, expect, it } from 'vitest'
import { stripVTControlCharacters } from 'util'

import { renderingFor } from '../../../lib/tap/render'

describe('lib/tap/render', () => {
  const renderCommand = (result: unknown, options: Record<string, string>): string | undefined => {
    const rendered = renderingFor('command')!.renderHuman(result, options)

    return rendered === undefined ? undefined : stripVTControlCharacters(rendered)
  }

  it('renders the row, its snapshots, and its console properties as one view', () => {
    const result = {
      id: '3',
      name: 'get',
      message: '#user',
      state: 'passed',
      type: 'parent',
      hook: { hookId: 'r2', hookName: 'test body' },
      snapshots: [{ index: 1, name: 'before' }],
      consoleProps: { name: 'get', type: 'command', props: { Selector: '#user' } },
    }

    expect(renderCommand(result, {})).to.eq([
      'TEST BODY · r2',
      '✓  3  get  #user  passed',
      '',
      'SNAPSHOTS (1)',
      '  #  NAME    TIME',
      '  1  before  —',
      '',
      'CONSOLE PROPS',
      '  Selector  #user',
    ].join('\n'))
  })

  it('renders a row the driver marked with a state the contract does not list', () => {
    const recreated = {
      id: '1',
      name: 'session',
      message: 'dana.okafor@example.com',
      state: 'warned',
      hook: { hookId: 'h1', hookName: 'before each' },
      snapshots: [],
    }

    expect(renderCommand(recreated, {})).toContain('session  dana.okafor@example.com')
  })

  // Declining prints the raw JSON, so a session on another version stays readable.
  it.each([
    ['reporter', { test: { id: 'r2', title: 'logs in' } }],
    ['reporter', { stats: { passed: 1, failed: 0, pending: 0, skipped: 0 }, tests: [{ id: 'r2', title: 'logs in', state: 'retried' }], suites: [] }],
    ['command', { id: '3', name: 'get', message: '#user' }],
    ['pin', { pinned: { test: 'r2' } }],
    ['pin', 'ok'],
  ])('declines a %s result of another shape', (command, result) => {
    expect(renderingFor(command)!.renderHuman(result, {})).to.eq(undefined)
  })

  it('has no rendering for a command that prints JSON', () => {
    expect(renderingFor('run-state')).to.eq(undefined)
  })

  it('has no rendering for a schema command without a registered view', () => {
    expect(renderingFor('health')).to.eq(undefined)
  })
})
