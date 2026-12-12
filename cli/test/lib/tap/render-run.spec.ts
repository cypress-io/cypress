import { describe, expect, it } from 'vitest'
import { stripVTControlCharacters } from 'util'

import { renderRunHuman, renderWaiting } from '../../../lib/tap/render/run'
import type { TapRunResult } from '../../../lib/tap/commands/run'

const render = (result: TapRunResult): string => stripVTControlCharacters(renderRunHuman(result))

describe('lib/tap/render/run', () => {
  it('acknowledges the requested spec as running and points at tap status', () => {
    const output = render({ spec: 'cypress/e2e/login.cy.ts', status: 'running' })

    expect(output).toBe([
      '● cypress/e2e/login.cy.ts is running',
      '',
      'use tap status to check progress',
    ].join('\n'))
  })

  it('warns that the plugins process has stopped between the acknowledgement and the pointer', () => {
    const output = render({ spec: 'cypress/e2e/login.cy.ts', status: 'running', pluginsError: 'The plugins process exited unexpectedly' })

    expect(output).toBe([
      '● cypress/e2e/login.cy.ts is running',
      '',
      'The plugins process exited unexpectedly',
      '',
      'use tap status to check progress',
    ].join('\n'))
  })

  describe('with --wait', () => {
    it('acknowledges the request while the verdict is still to come', () => {
      expect(stripVTControlCharacters(renderWaiting('cypress/e2e/login.cy.ts'))).toBe([
        '● cypress/e2e/login.cy.ts is running',
        'waiting for it to finish',
        '',
      ].join('\n'))
    })

    const startedAt = '2026-12-10T15:30:01.204Z'
    const startedLabel = `(started at ${new Date(startedAt).toLocaleTimeString('en-US')})`

    it('reports a passed run under its verdict icon, with its counts', () => {
      const output = render({ spec: 'cypress/e2e/login.cy.ts', status: 'passed', startedAt, totalTests: 4, results: { passed: 4, failed: 0, pending: 0, skipped: 0 } })

      expect(output).toBe([
        `✓ cypress/e2e/login.cy.ts  ${startedLabel}`,
        '✓ 4  ✖ --  ○ --',
      ].join('\n'))
    })

    it('labels the time of a spec that failed to build as when it failed, since it never started', () => {
      const failedAt = '2026-12-10T15:30:02.418Z'
      const output = render({ spec: 'cypress/e2e/login.cy.ts', status: 'failed', startedAt: failedAt, error: 'Error: Webpack Compilation Error' })

      expect(output.split('\n')[0]).toBe(`✖ cypress/e2e/login.cy.ts  (failed at ${new Date(failedAt).toLocaleTimeString('en-US')})`)
    })

    it('reports a spec that failed to build with its reason and the plugins error, and no counts', () => {
      const output = render({ spec: 'cypress/e2e/login.cy.ts', status: 'failed', startedAt: null, error: 'Error: Webpack Compilation Error', pluginsError: 'The plugins process exited unexpectedly' })

      expect(output).toBe([
        '✖ cypress/e2e/login.cy.ts',
        '',
        'Error: Webpack Compilation Error',
        '',
        'The plugins process exited unexpectedly',
      ].join('\n'))
    })
  })
})
