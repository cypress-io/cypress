/// <reference types="vitest/jsdom" />
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { REMOTE_SHADOW_ATTACHED_EVENT } from '@packages/types'
import { patchAttachShadow } from '../../../../injection/patches/attachShadow'

describe('patchAttachShadow', () => {
  const reported = vi.fn()

  beforeAll(() => {
    patchAttachShadow(window)
    window.addEventListener(REMOTE_SHADOW_ATTACHED_EVENT, (event) => reported(event.composedPath()[0]), { capture: true })
  })

  it('reports an element in the page that gets an open shadow root', () => {
    const host = document.body.appendChild(document.createElement('div'))
    const root = host.attachShadow({ mode: 'open' })

    expect(root).toBe(host.shadowRoot)
    expect(reported).toHaveBeenLastCalledWith(host)
  })

  it('reports a host inside another shadow root', () => {
    const outer = document.body.appendChild(document.createElement('div')).attachShadow({ mode: 'open' })
    const inner = outer.appendChild(document.createElement('span'))

    inner.attachShadow({ mode: 'open' })

    expect(reported).toHaveBeenLastCalledWith(inner)
  })

  it('does not report a closed shadow root or an element outside the page', () => {
    reported.mockClear()
    document.body.appendChild(document.createElement('div')).attachShadow({ mode: 'closed' })
    document.createElement('div').attachShadow({ mode: 'open' })

    expect(reported).not.toHaveBeenCalled()
  })
})
