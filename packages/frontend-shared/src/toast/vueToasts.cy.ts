import { CombinedError } from '@urql/core'
import { GraphQLError } from 'graphql'
import { defineComponent, h } from 'vue'
import { showError } from '../graphql/urqlClient'
import { showToast } from './toastService'
import { vueToasts } from './vueToasts'

const Empty = defineComponent({ render: () => h('div') })

describe('vueToasts', () => {
  beforeEach(() => {
    // vue-toastification mounts its containers into document.body, outside the
    // component test's root, so they outlive the app of an earlier test
    cy.document().then((doc) => doc.querySelectorAll('.Vue-Toastification__container').forEach((el) => el.remove()))
    cy.mount(Empty, { global: { plugins: [vueToasts] } })
  })

  it('shows a GraphQL error from the urql client as an error toast until it is closed', () => {
    const graphQLError = new GraphQLError(
      'Cannot return null for non-nullable field CurrentProject.title.',
      undefined,
      undefined,
      undefined,
      ['currentProject', 'title'],
    )

    showError(new CombinedError({ graphQLErrors: [graphQLError] }))

    cy.get('.Vue-Toastification__container.bottom-right .Vue-Toastification__toast--error')
    .should('contain.text', 'GraphQL Field Path: [currentProject, title]')
    .and('contain.text', 'Cannot return null for non-nullable field CurrentProject.title.')

    // vue-toastification only renders the progress bar for a toast that times out
    cy.get('.Vue-Toastification__toast--error').should('have.length', 1)
    .find('.Vue-Toastification__progress-bar').should('not.exist')

    cy.get('.Vue-Toastification__toast--error .Vue-Toastification__close-button').click()

    cy.get('.Vue-Toastification__toast--error').should('not.exist')
  })

  it('forwards the type, message and callbacks of a toast to vue-toastification', () => {
    const onClick = cy.stub().as('onClick')
    const onClose = cy.stub().as('onClose')

    showToast({ type: 'info', message: 'Server updated, click to relaunch', timeout: false, onClick, onClose })

    cy.contains('.Vue-Toastification__toast--info .Vue-Toastification__toast-body', 'Server updated, click to relaunch').click()
    cy.get('@onClick').should('have.been.calledOnce')
    cy.get('.Vue-Toastification__close-button').click()
    cy.get('@onClose').should('have.been.calledOnce')
  })

  it('stops rendering toasts for an app once it unmounts', () => {
    // Mounting again unmounts the first app but leaves its toast containers on
    // the page, where a listener it left behind would render a second copy
    cy.mount(Empty, { global: { plugins: [vueToasts] } })

    cy.then(() => showToast({ type: 'success', message: 'Project created' }))

    cy.contains('.Vue-Toastification__toast--success', 'Project created')
    cy.get('.Vue-Toastification__toast--success').should('have.length', 1)
  })
})
