import { describe, expect, it } from 'vitest'
import { stripVTControlCharacters } from 'util'

import { renderInspectHuman } from '../../../lib/tap/render/inspect'
import type { FrameInspectResult } from '../../../lib/tap/commands/inspect'

const render = (result: FrameInspectResult): string => stripVTControlCharacters(renderInspectHuman(result))

describe('lib/tap/render/inspect', () => {
  it('renders a found element as attribute/accessibility/box/style sections', () => {
    const output = render({
      selector: '[data-testid=username]',
      found: true,
      tag: 'input',
      attributes: { 'data-testid': 'username', name: 'username' },
      aria: { role: 'textbox', name: 'Username', states: ['disabled'] },
      box: { x: 8, y: 40, width: 200, height: 30 },
      styles: { display: 'block', color: 'rgb(0, 0, 0)' },
    })

    expect(output).toBe([
      'ATTRIBUTES (2)',
      '  data-testid  username',
      '  name         username',
      '',
      'ACCESSIBILITY',
      '  role    textbox',
      '  name    Username',
      '  states  disabled',
      '',
      'BOX',
      '  x 8   y 40   width 200   height 30',
      '',
      'STYLES (2)',
      '  display  block',
      '  color    rgb(0, 0, 0)',
    ].join('\n'))
  })

  it('renders a not-found result on a single line', () => {
    expect(render({ selector: '.missing', found: false })).toBe('\'.missing\'  not found')
  })

  it('omits the accessibility block when there is no aria node', () => {
    const output = render({ selector: 'div', found: true, tag: 'div', attributes: { id: 'x' } })

    expect(output).not.toContain('ACCESSIBILITY')
    expect(output).toContain('ATTRIBUTES (1)')
  })
})
