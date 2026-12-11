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

  it('reports a value set as a number or a date, or by stepping or replacing a range', () => {
    const quantity = document.body.appendChild(Object.assign(document.createElement('input'), { type: 'number', value: '1' }))
    const due = document.body.appendChild(Object.assign(document.createElement('input'), { type: 'date' }))
    const notes = document.body.appendChild(Object.assign(document.createElement('textarea'), { value: 'Lovelace' }))

    reported.mockClear()

    quantity.valueAsNumber = 42
    expect(reported).toHaveBeenLastCalledWith(quantity)

    quantity.stepUp(3)
    expect(quantity.value).to.eq('45')
    expect(reported).toHaveBeenCalledTimes(2)

    due.valueAsDate = new Date(Date.UTC(2026, 0, 2))
    expect(due.value).to.eq('2026-01-02')
    expect(reported).toHaveBeenLastCalledWith(due)

    notes.setRangeText('Ada ', 0, 0)
    expect(notes.value).to.eq('Ada Lovelace')
    expect(reported).toHaveBeenLastCalledWith(notes)
  })

  it('reports a selection made through the options collection', () => {
    const select = document.body.appendChild(document.createElement('select'))

    select.append(new Option('Ada', 'ada'), new Option('Grace', 'grace'))
    select.options.selectedIndex = 1

    expect(select.value).to.eq('grace')
    expect(reported).toHaveBeenLastCalledWith(select.options[1])
  })

  it('does not report a field outside the page', () => {
    reported.mockClear()
    document.createElement('textarea').value = 'notes'

    expect(reported).not.toHaveBeenCalled()
  })
})
