import { IconActionAddCircleLarge } from '@cypress-design/vue-icon'
import { defineReactIsland } from '../react-island/defineReactIsland'
import { ReactDesignSystemSample } from './__fixtures__/ReactDesignSystemSample'

const ReactDesignSystemSampleIsland = defineReactIsland(ReactDesignSystemSample)

function computedStyle ($el: JQuery<HTMLElement | SVGElement>, property: string) {
  return window.getComputedStyle($el[0]).getPropertyValue(property)
}

describe('@cypress-design React components', () => {
  beforeEach(() => {
    cy.mount(() => (
      <div class="text-gray-800">
        <IconActionAddCircleLarge data-cy="vue-icon" fillColor="indigo-500" strokeColor="white" />
        <div data-cy="reference-bg" class="bg-indigo-500" />
        <div data-cy="reference-disabled-bg" class="bg-gray-50" />
        <ReactDesignSystemSampleIsland />
      </div>
    ))
  })

  it('gives React icons the same color classes and styles as Vue icons', () => {
    cy.get('[data-cy="react-icon"]')
    .should('have.class', 'icon-light-indigo-500')
    .and('have.class', 'icon-dark-white')

    cy.get('[data-cy="vue-icon"]').then(($vueIcon) => {
      // Without the icon-light rule the circle falls back to currentColor
      const textColor = computedStyle($vueIcon, 'color')
      const vueFill = computedStyle($vueIcon.find('.icon-light'), 'fill')
      const vueStroke = computedStyle($vueIcon.find('.icon-dark'), 'stroke')

      expect(vueFill).not.to.eq(textColor)

      cy.get('[data-cy="react-icon"] .icon-light').should(($circle) => {
        expect(computedStyle($circle, 'fill')).to.eq(vueFill)
      })

      cy.get('[data-cy="react-icon"] .icon-dark').should(($path) => {
        expect(computedStyle($path, 'stroke')).to.eq(vueStroke)
      })
    })
  })

  it('styles the React button with Tailwind', () => {
    cy.get('[data-cy="reference-bg"]').then(($reference) => {
      cy.get('[data-cy="react-button"]')
      .should('have.class', 'bg-indigo-500')
      .and(($button) => {
        expect(computedStyle($button, 'background-color')).to.eq(computedStyle($reference, 'background-color'))
        expect(computedStyle($button, 'color')).not.to.eq(computedStyle($reference, 'color'))
      })
      .and('contain.text', 'Run 3 specs')
    })
  })

  // Tabs and Textbox take their classes from the @cypress-design/constants-* packages
  it('styles the React tabs with Tailwind', () => {
    cy.get('[data-cy="react-tabs"]')
    .should('have.class', 'p-[4px]')
    .and(($tabs) => {
      expect(computedStyle($tabs, 'padding-top')).to.eq('4px')
    })
    .and('contain.text', 'Runs')
  })

  it('styles the disabled React textbox with Tailwind', () => {
    cy.get('[data-cy="reference-disabled-bg"]').then(($reference) => {
      const disabledBackground = computedStyle($reference, 'background-color')

      cy.get('[data-cy="react-textbox-disabled"]').closest('label').should(($wrapper) => {
        expect(computedStyle($wrapper, 'background-color')).to.eq(disabledBackground)
      })

      cy.get('[data-cy="react-textbox"]').closest('label').should(($wrapper) => {
        expect(computedStyle($wrapper, 'background-color')).not.to.eq(disabledBackground)
      })
    })
  })
})
