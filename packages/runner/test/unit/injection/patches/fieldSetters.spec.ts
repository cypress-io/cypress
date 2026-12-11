/// <reference types="vitest/jsdom" />
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { REMOTE_FIELD_SET_EVENT } from '@packages/types'
import { patchFieldSetters } from '../../../../injection/patches/fieldSetters'

describe('patchFieldSetters', () => {
  const reported = vi.fn()

  beforeAll(() => {
    patchFieldSetters(window)
    window.addEventListener(REMOTE_FIELD_SET_EVENT, (event) => reported(event.composedPath()[0]), { capture: true })
  })

  it('reports a field in the page whose value a script sets, and still sets it', () => {
    const input = document.body.appendChild(document.createElement('input'))

    input.value = 'Grace Hopper'

    expect(input.value).to.eq('Grace Hopper')
    expect(reported).toHaveBeenLastCalledWith(input)
  })

  it('reports checked state and selection', () => {
    const checkbox = document.body.appendChild(Object.assign(document.createElement('input'), { type: 'checkbox' }))
    const select = document.body.appendChild(document.createElement('select'))

    select.append(new Option('Ada', 'ada'), new Option('Grace', 'grace'))

    checkbox.checked = true
    expect(reported).toHaveBeenLastCalledWith(checkbox)

    select.selectedIndex = 1
    expect(reported).toHaveBeenLastCalledWith(select)

    select.options[0].selected = true
    expect(reported).toHaveBeenLastCalledWith(select.options[0])
  })

  it('does not report a field outside the page', () => {
    reported.mockClear()
    document.createElement('textarea').value = 'notes'

    expect(reported).not.toHaveBeenCalled()
  })
})
