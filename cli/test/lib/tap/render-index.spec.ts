import { describe, expect, it } from 'vitest'
import { stripVTControlCharacters } from 'util'

import type { TapReporterSpecView, TapReporterView } from '@packages/cypress-sessions'
import { nativeRenderings, renderingFor } from '../../../lib/tap/render'
import { renderAmbiguousHuman } from '../../../lib/tap/render/ambiguous'
import { renderDomHuman } from '../../../lib/tap/render/dom'
import { renderReporterHuman, renderReporterSpecHuman } from '../../../lib/tap/render/reporter'
import type { FrameAmbiguousResult } from '../../../lib/tap/aut/single-match'
import type { FrameDomResult } from '../../../lib/tap/commands/dom'

describe('lib/tap/render', () => {
  const render = (command: string, result: unknown, options: Record<string, string> = {}): string | undefined => {
    const rendered = renderingFor(command)!.renderHuman(result, options)

    return rendered === undefined ? undefined : stripVTControlCharacters(rendered)
  }

  const renderCommand = (result: unknown, options: Record<string, string>): string | undefined => render('command', result, options)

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

  it('renders a reporter result as the spec overview or the single test, by its shape', () => {
    const test = { id: 'r2', title: 'logs in', state: 'passed' }

    const overview: TapReporterSpecView = { spec: 'cypress/e2e/login.cy.ts', stats: { passed: 1, failed: 0, pending: 0, skipped: 0 }, tests: [{ ...test, state: 'passed' }], suites: [] }
    const single: TapReporterView = { test: { ...test, fullTitle: 'Login > logs in', state: 'passed' }, hooks: [], sessions: [], agents: [], routes: [], commands: [] }

    expect(render('reporter', overview)).toBe(stripVTControlCharacters(renderReporterSpecHuman(overview)))
    expect(render('reporter', single)).toBe(stripVTControlCharacters(renderReporterHuman(single)))
  })

  it('renders a pin result', () => {
    expect(render('pin', { cleared: true })).toBe('⚲ PIN CLEARED')
  })

  it.each(['dom', 'aria', 'inspect'] as const)('renders an ambiguous selector in place of the %s read', (command) => {
    const ambiguous: FrameAmbiguousResult = { ambiguous: true, selector: '.item', count: 2, selectors: [{ index: 0, selector: '#first' }, { index: 1, selector: '#second' }] }

    expect(nativeRenderings[command](ambiguous)).toBe(renderAmbiguousHuman(ambiguous))
  })

  it('renders the read itself when the selector matched one element', () => {
    const read: FrameDomResult = { found: true, html: '<p id="user">Dana Okafor</p>' }

    expect(nativeRenderings.dom(read)).toBe(renderDomHuman(read))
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
