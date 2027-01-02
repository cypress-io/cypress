import React from 'react'
import Command from './command'
import CommandModel from './command-model'
import type { ErrProps } from '../errors/err-model'
import type { SessionStatus } from '../sessions/utils'
import type { TestState } from '@packages/types'
import events from '../lib/events'

describe('commands', () => {
  describe('test states', () => {
    it('warned command', () => {
      cy.mount(
        <div>
          <Command
            key={status}
            model={
              new CommandModel({
                name: 'session',
                message: 'user1',
                state: 'warned',
                sessionInfo: {
                  id: 'user1',
                  isGlobalSession: false,
                  status: 'recreated',
                },
                number: 1,
                type: 'parent',
                hookId: '1',
                testId: '1',
                id: 1,
                numElements: 1,
              })
            }
            scrollIntoView={() => {}}
            aliasesWithDuplicates={[]}
          />
        </div>,
      )

      cy.percySnapshot()
    })
  })

  describe('command name class', () => {
    const mountCommand = (name: string) => {
      cy.mount(
        <div>
          <Command
            model={new CommandModel({
              name,
              state: 'passed',
              numElements: 1,
              hookId: '1',
              id: 1,
              testId: '1',
            })}
            scrollIntoView={() => {}}
            aliasesWithDuplicates={[]}
          />
        </div>,
      )
    }

    it('uses the command name as the class suffix', () => {
      mountCommand('get')

      cy.get('li.command').should('have.class', 'command-name-get')
    })

    it('collapses each run of whitespace in the command name into one dash', () => {
      mountCommand('my  custom\tcommand')

      cy.get('li.command').should('have.class', 'command-name-my-custom-command')
    })
  })

  describe('label', () => {
    const mountGroup = (displayName?: string) => {
      cy.mount(
        <div>
          <Command
            model={new CommandModel({
              name: 'group',
              displayName,
              message: 'Fill in shipping address',
              state: 'passed',
              type: 'parent',
              numElements: 1,
              hookId: '1',
              id: 1,
              testId: '1',
            })}
            scrollIntoView={() => {}}
            aliasesWithDuplicates={[]}
          />
        </div>,
      )
    }

    it('shows the message alone as the label when displayName is empty', () => {
      mountGroup('')

      cy.get('.command-method').should('have.text', 'Fill in shipping address')
      cy.get('.command-method').should('have.class', 'command-method-label')
      cy.get('.command-message').should('not.exist')
    })

    it('shows the displayName before the message', () => {
      mountGroup('step')

      cy.get('.command-method').should('have.text', 'step')
      cy.get('.command-method').should('not.have.class', 'command-method-label')
      cy.get('.command-message').should('have.text', 'Fill in shipping address')
    })

    it('shows the name before the message when there is no displayName', () => {
      mountGroup()

      cy.get('.command-method').should('have.text', 'group')
      cy.get('.command-message').should('have.text', 'Fill in shipping address')
    })
  })

  describe('sessionPill', () => {
    const statusList: Array<{
      state: TestState
      status: SessionStatus
    }> = [
      {
        state: 'pending',
        status: 'creating',
      },
      {
        state: 'passed',
        status: 'created',
      },
      {
        state: 'pending',
        status: 'restoring',
      },
      {
        state: 'passed',
        status: 'restored',
      },
      {
        state: 'warned',
        status: 'recreating',
      },
      {
        state: 'warned',
        status: 'recreated',
      },
      {
        state: 'failed',
        status: 'failed',
      },
      {
        state: 'passed',
        status: 'created',
      },
    ]

    it('session status in command', () => {
      cy.mount(
        <div>
          {statusList.map(({ state, status }, index) => (
            <Command
              key={status}
              model={
                new CommandModel({
                  name: 'session',
                  message: 'user1',
                  state,
                  sessionInfo: {
                    id: 'user1',
                    isGlobalSession: false,
                    status,
                  },
                  number: index,
                  type: 'parent',
                  hookId: '1',
                  testId: '1',
                  id: index,
                  numElements: 1,
                })
              }
              scrollIntoView={() => {}}
              aliasesWithDuplicates={[]}
            />
          ))}
        </div>,
      )

      cy.get('.command-name-session').last().click()

      cy.percySnapshot()
    })
  })

  describe('prompt', () => {
    let config

    beforeEach(() => {
      config = cy.stub(Cypress, 'config').log(false)
      config.callThrough()
    })

    it('should render prompt get code button when state is passed', () => {
      cy.mount(
        <div>
          <Command
            model={
              new CommandModel({
                name: 'prompt',
                state: 'passed',
                numElements: 1,
                hookId: '1',
                id: 1,
                testId: '1',
              })
            }
            scrollIntoView={() => {}}
            aliasesWithDuplicates={[]}
          />
        </div>,
      )

      cy.get('.command-prompt-get-code').should('be.visible').should('have.text', 'Code')
      cy.get('.command-prompt-get-code-indicator').should('be.visible')

      cy.percySnapshot()
    })

    it('should not render prompt get code button when state is failed with no error', () => {
      cy.mount(
        <div>
          <Command
            model={
              new CommandModel({
                name: 'prompt',
                state: 'failed',
                numElements: 1,
                hookId: '1',
                id: 1,
                testId: '1',
              })
            }
            scrollIntoView={() => {}}
            aliasesWithDuplicates={[]}
          />
        </div>,
      )

      cy.get('.command-prompt-get-code').should('not.exist')
      cy.get('.command-prompt-get-code-indicator').should('not.exist')

      cy.percySnapshot()
    })

    it('should render prompt get code button when state is failed with non-excluded error', () => {
      config.withArgs('experimentalPromptCommand').returns(true)
      cy.mount(
        <div>
          <Command
            model={
              new CommandModel({
                name: 'prompt',
                state: 'failed',
                err: { name: 'SomeOtherError' } as ErrProps,
                numElements: 1,
                hookId: '1',
                id: 1,
                testId: '1',
              })
            }
            scrollIntoView={() => {}}
            aliasesWithDuplicates={[]}
          />
        </div>,
      )

      cy.get('.command-prompt-get-code').should('be.visible').should('have.text', 'Code')
      cy.get('.command-prompt-get-code-indicator').should('be.visible')
    })

    it('should not render prompt get code button when state is failed with PromptDisabledError', () => {
      config.withArgs('experimentalPromptCommand').returns(true)
      cy.mount(
        <div>
          <Command
            model={
              new CommandModel({
                name: 'prompt',
                state: 'failed',
                err: { name: 'PromptDisabledError' } as ErrProps,
                numElements: 1,
                hookId: '1',
                id: 1,
                testId: '1',
              })
            }
            scrollIntoView={() => {}}
            aliasesWithDuplicates={[]}
          />
        </div>,
      )

      cy.get('.command-prompt-get-code').should('not.exist')
      cy.get('.command-prompt-get-code-indicator').should('not.exist')
    })

    it('should not render prompt get code button when state is failed with PromptAuthenticationError', () => {
      config.withArgs('experimentalPromptCommand').returns(true)
      cy.mount(
        <div>
          <Command
            model={
              new CommandModel({
                name: 'prompt',
                state: 'failed',
                err: { name: 'PromptAuthenticationError' } as ErrProps,
                numElements: 1,
                hookId: '1',
                id: 1,
                testId: '1',
              })
            }
            scrollIntoView={() => {}}
            aliasesWithDuplicates={[]}
          />
        </div>,
      )

      cy.get('.command-prompt-get-code').should('not.exist')
      cy.get('.command-prompt-get-code-indicator').should('not.exist')
    })

    it('should not render prompt get code button when state is failed with PromptUsageLimitError', () => {
      config.withArgs('experimentalPromptCommand').returns(true)
      cy.mount(
        <div>
          <Command
            model={
              new CommandModel({
                name: 'prompt',
                state: 'failed',
                err: { name: 'PromptUsageLimitError' } as ErrProps,
                numElements: 1,
                hookId: '1',
                id: 1,
                testId: '1',
              })
            }
            scrollIntoView={() => {}}
            aliasesWithDuplicates={[]}
          />
        </div>,
      )

      cy.get('.command-prompt-get-code').should('not.exist')
      cy.get('.command-prompt-get-code-indicator').should('not.exist')
    })

    it('should not render prompt get code button when state is not passed', () => {
      cy.mount(
        <div>
          <Command
            model={
              new CommandModel({
                name: 'prompt',
                state: 'pending',
                numElements: 1,
                hookId: '1',
                id: 1,
                testId: '1',
              })
            }
            scrollIntoView={() => {}}
            aliasesWithDuplicates={[]}
          />
        </div>,
      )

      cy.get('.command-prompt-get-code').should('not.exist')
      cy.get('.command-prompt-get-code-indicator').should('not.exist')
    })

    describe('Feedback button', () => {
      const promptCommandModel = () => new CommandModel({
        name: 'prompt',
        state: 'passed',
        numElements: 1,
        hookId: '1',
        id: 1,
        testId: '1',
      })

      it('should render Feedback button when state is passed', () => {
        cy.mount(
          <div>
            <Command
              model={promptCommandModel()}
              scrollIntoView={() => {}}
              aliasesWithDuplicates={[]}
            />
          </div>,
        )

        cy.get('.command-prompt-get-feedback').should('be.visible').should('contain.text', 'Feedback')
        cy.percySnapshot()
      })

      it('should render Feedback button when state is failed', () => {
        cy.mount(
          <div>
            <Command
              model={new CommandModel({
                name: 'prompt',
                state: 'failed',
                numElements: 1,
                hookId: '1',
                id: 1,
                testId: '1',
              })}
              scrollIntoView={() => {}}
              aliasesWithDuplicates={[]}
            />
          </div>,
        )

        cy.get('.command-prompt-get-feedback').should('exist')
      })

      it('should emit external:open with backend URL when Feedback button is clicked', () => {
        const feedbackUrl = 'https://example.com/feedback-from-backend'

        const backendRequestHandler = cy.stub(Cypress, 'backendRequestHandler').log(false)

        backendRequestHandler.withArgs('prompt:backend:request', 'prompt:get-feedback-url').resolves(feedbackUrl)
        backendRequestHandler.callThrough()

        cy.spy(events, 'emit')

        cy.mount(
          <div>
            <Command
              model={promptCommandModel()}
              scrollIntoView={() => {}}
              aliasesWithDuplicates={[]}
            />
          </div>,
        )

        cy.get('.command-prompt-get-feedback').click()
        cy.then(() => {
          expect(events.emit).to.be.calledWith('external:open', feedbackUrl)
        })
      })

      it('should emit external:open with fallback URL when backend request fails', () => {
        const fallbackUrl = 'https://on.cypress.io/report-cy-prompt-issue'

        const backendRequestHandler = cy.stub(Cypress, 'backendRequestHandler').log(false)

        backendRequestHandler.withArgs('prompt:backend:request', 'prompt:get-feedback-url').rejects(new Error('Backend unavailable'))
        backendRequestHandler.callThrough()

        cy.spy(events, 'emit')

        cy.mount(
          <div>
            <Command
              model={promptCommandModel()}
              scrollIntoView={() => {}}
              aliasesWithDuplicates={[]}
            />
          </div>,
        )

        cy.get('.command-prompt-get-feedback').click()
        cy.then(() => {
          expect(events.emit).to.be.calledWith('external:open', fallbackUrl)
        })
      })
    })
  })
})
