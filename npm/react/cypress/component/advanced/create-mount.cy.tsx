import React from 'react'
import { getContainerEl, ROOT_SELECTOR } from '@cypress/mount-utils'
import { makeMountFn } from '@cypress/react'

describe('makeMountFn', () => {
  it('throws without the options that render the component', () => {
    expect(() => makeMountFn('mount', <button>Sign in</button>))
    .to.throw('internalMountOptions must be provided with `render` and `reactDom` parameters')
  })
})

describe('getContainerEl', () => {
  let root: Element

  beforeEach(() => {
    root = getContainerEl()
  })

  afterEach(() => {
    root.setAttribute('data-cy-root', '')
  })

  it('throws when the page has no root element to mount into', () => {
    root.removeAttribute('data-cy-root')

    expect(() => getContainerEl()).to.throw(`No element found that matches selector ${ROOT_SELECTOR}`)
  })
})
