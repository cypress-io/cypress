/** @jsxImportSource react */
import { useState } from 'react'
import { useMutation } from 'urql'
import { VerticalBrowserListItemsFragmentDoc, VerticalBrowserListItems_SetBrowserDocument } from '../../../src/generated/graphql-test'
import type { VerticalBrowserListItemsFragment } from '../../../src/generated/graphql-test'

function BrowserPicker ({ gql }: { gql: VerticalBrowserListItemsFragment }) {
  const [, setBrowser] = useMutation(VerticalBrowserListItems_SetBrowserDocument)
  const [picked, setPicked] = useState<string | null>(null)

  return (
    <section data-cy="react-browser-picker">
      <svg className="animate-spin" data-cy="react-spinner" />
      <ul>
        {gql.browsers?.map((browser) => (
          <li key={browser.id}>
            <button
              type="button"
              data-cy="react-browser"
              onClick={() => {
                setPicked(browser.displayName)
                void setBrowser({ id: browser.id, specPath: null })
              }}
            >
              {browser.displayName} {browser.majorVersion}
            </button>
          </li>
        ))}
      </ul>
      {picked && <p data-cy="react-picked">Picked {picked}</p>}
    </section>
  )
}

describe('React component test harness', () => {
  it('mounts a React component with a GraphQL fragment from the stubbed schema', () => {
    cy.mountFragmentReact(VerticalBrowserListItemsFragmentDoc, {
      render: (gql) => <BrowserPicker gql={gql} />,
    })

    cy.get('[data-cy="react-browser"]').first().should('have.text', 'Electron 73')
  })

  it('applies onResult before rendering', () => {
    cy.mountFragmentReact(VerticalBrowserListItemsFragmentDoc, {
      onResult: (result) => {
        result.browsers = (result.browsers ?? []).slice(1, 2)
      },
      render: (gql) => <BrowserPicker gql={gql} />,
    })

    cy.get('[data-cy="react-browser"]').should('have.length', 1).and('have.text', 'Chrome 78')
  })

  it('sends React mutations through the resolvers cy.stubMutationResolver registers', () => {
    const setBrowser = cy.stub().as('setBrowser')

    cy.stubMutationResolver(VerticalBrowserListItems_SetBrowserDocument, (defineResult, variables) => {
      setBrowser(variables)
    })

    cy.mountFragmentReact(VerticalBrowserListItemsFragmentDoc, {
      render: (gql) => <BrowserPicker gql={gql} />,
    })

    cy.contains('[data-cy="react-browser"]', 'Chrome').click()
    cy.get('[data-cy="react-picked"]').should('have.text', 'Picked Chrome')
    cy.get('@setBrowser').should('have.been.calledOnceWith', { id: Cypress.sinon.match.string, specPath: null })
  })

  it('keeps the test client when the mounted component rerenders', () => {
    const setBrowser = cy.stub().as('setBrowser')
    let fragment: VerticalBrowserListItemsFragment | undefined

    cy.stubMutationResolver(VerticalBrowserListItems_SetBrowserDocument, (defineResult, variables) => {
      setBrowser(variables)
    })

    cy.mountFragmentReact(VerticalBrowserListItemsFragmentDoc, {
      render: (gql) => {
        fragment = gql

        return <BrowserPicker gql={gql} />
      },
    }).then(({ rerender }) => {
      cy.get('[data-cy="react-browser"]').should('have.length.greaterThan', 1).then(() => {
        if (!fragment) {
          throw new Error('the fragment did not render')
        }

        rerender(<BrowserPicker gql={{ ...fragment, browsers: fragment.browsers?.slice(1, 2) ?? null }} />)
      })
    })

    cy.get('[data-cy="react-browser"]').should('have.length', 1).click()
    cy.get('@setBrowser').should('have.been.calledOnceWith', { id: Cypress.sinon.match.string, specPath: null })
  })

  it('takes a Percy snapshot and restores the element overrides afterwards', () => {
    cy.mountFragmentReact(VerticalBrowserListItemsFragmentDoc, {
      render: (gql) => <BrowserPicker gql={gql} />,
    })

    cy.get('[data-cy="react-browser"]').should('have.length.greaterThan', 1)

    const onOverride = cy.stub().as('onOverride')

    cy.percySnapshot({
      elementOverrides: {
        '[data-cy="react-browser-picker"]': ($el) => {
          onOverride($el.length)
          $el.attr('data-snapshot', 'true')
        },
      },
    })

    cy.get('@onOverride').should('have.been.calledOnceWith', 1)
    cy.get('[data-cy="react-browser-picker"]').should('not.have.attr', 'data-snapshot')
    cy.get('[data-cy="react-spinner"]').should('not.have.attr', 'style')

    // React still owns the DOM after the overrides are reverted
    cy.contains('[data-cy="react-browser"]', 'Chrome').click()
    cy.get('[data-cy="react-picked"]').should('have.text', 'Picked Chrome')
  })

  it('mounts a React element with cy.mountReact', () => {
    cy.mountReact(<p data-cy="react-plain">Project settings</p>)

    cy.get('[data-cy="react-plain"]').should('have.text', 'Project settings')
  })
})
