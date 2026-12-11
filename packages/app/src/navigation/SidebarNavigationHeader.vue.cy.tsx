import SidebarNavigationHeader from './SidebarNavigationHeader.vue'
import { SidebarNavigationHeaderFragmentDoc } from '../generated/graphql-test'

describe('SidebarNavigationHeader', () => {
  it('renders e2e icon', () => {
    cy.mountFragment(SidebarNavigationHeaderFragmentDoc, {
      render: (gql) => <div class="p-[16px]"><SidebarNavigationHeader gql={gql} isNavBarExpanded /></div>,
    })

    cy.get('[data-cy="testing-type-e2e"]')
    .should('have.class', 'icon-dark-teal-600')
    .and('have.class', 'icon-light-jade-300')
    .within(() => {
      cy.get('.icon-dark').first().should('have.css', 'fill', 'rgb(0, 89, 93)')
      cy.get('.icon-light').first().should('have.css', 'fill', 'rgb(105, 211, 167)')
    })

    cy.contains('test-project')
  })

  it('renders component icon', () => {
    cy.mountFragment(SidebarNavigationHeaderFragmentDoc, {
      onResult: (res) => {
        if (!res || !res.currentProject) {
          return
        }

        res.currentProject.currentTestingType = 'component'
      },
      render: (gql) => <div class="p-[16px]"><SidebarNavigationHeader gql={gql} isNavBarExpanded /></div>,
    })

    cy.get('[data-cy="testing-type-component"]').should('exist')
    cy.contains('test-project')
  })
})
