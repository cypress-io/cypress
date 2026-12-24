import _ from 'lodash'
import type { MouseEvent } from 'react'
import React, { useCallback } from 'react'
import cs from 'classnames'
import { observer } from 'mobx-react'
import Markdown from 'markdown-it'

import Collapsible from '../collapsible/collapsible'
import ErrorCodeFrame from '../errors/error-code-frame'
import ErrorStack from '../errors/error-stack'

import events from '../lib/events'
import FlashOnClick from '../lib/flash-on-click'
import { onEnterOrSpace } from '../lib/util'
import type Err from './err-model'
import { formattedMessage } from '../commands/command'

import WarningIcon from '@packages/frontend-shared/src/assets/icons/warning_x8.svg'
import TerminalIcon from '@packages/frontend-shared/src/assets/icons/technology-terminal_x16.svg'
import { IconChevronRightMedium } from '@cypress-design/react-icon'

interface DocsUrlProps {
  url: string | string[]
  title: string | null
}

const DocsUrl = ({ url, title }: DocsUrlProps) => {
  if (!url) return null

  const openUrl = (url: string) => (e: React.MouseEvent) => {
    e.preventDefault()

    events.emit('external:open', url)
  }

  const urlArray = _.castArray(url)

  return _.map(urlArray, (url) => (
    <a className="runnable-err-docs-url" href={url} key={url} onClick={openUrl(url)}>
      {title || 'Learn more'}
    </a>
  ))
}

const TriggerAction = ({ triggerAction }: { triggerAction: 'loginModal' | 'projectConnectModal' }) => {
  const openTriggerActionModal = () => {
    events.emit('open:login:connect:modal', {
      utmMedium: 'Reporter Error Learn More',
    })
  }

  return (
    <div className="runnable-err-trigger-action">
      <a onClick={openTriggerActionModal}>
        {triggerAction === 'loginModal' ? 'Log in to Cypress Cloud.' : 'Connect project to Cypress Cloud.'}
      </a>
    </div>
  )
}

interface TestErrorProps {
  err?: Err
  testId?: string
  commandId?: number
  // the command group level to nest the recovered in-test error
  groupLevel?: number
}

const TestError: React.FC<TestErrorProps> = ({ err, groupLevel = 0, testId, commandId }) => {
  const _onPrint = useCallback((e: MouseEvent) => {
    e.stopPropagation()
    events.emit('show:error', { err, groupLevel, testId, commandId })
  }, [err, groupLevel, testId, commandId])

  if (!err || !err.displayMessage) return null

  const md = new Markdown('zero')

  md.enable(['backticks', 'emphasis', 'escape'])

  const { codeFrame } = err

  const groupPlaceholder: Array<JSX.Element> = []

  if (err.isRecovered) {
    // cap the group nesting to 5 levels to keep the log text legible
    for (let i = 0; i < groupLevel; i++) {
      groupPlaceholder.push(<span key={`${err.name}-err-${i}`} className="err-group-block" />)
    }
  }

  const _header = (
    <>
      <IconChevronRightMedium className="err-collapsible-indicator" size="16" strokeColor="red-400" />
      Stack trace
    </>
  )

  return (
    <div className={cs('runnable-err', { 'recovered-test-err': err.isRecovered })}>
      <div className="runnable-err-header">
        {groupPlaceholder}
        <div className={cs('runnable-err-icon', { 'runnable-err-icon-group': groupPlaceholder.length > 0 })}>
          <WarningIcon />
        </div>
        <div className="runnable-err-name">
          {err.name}
        </div>
      </div>
      <div className="runnable-err-body">
        {groupPlaceholder}
        <div className="runnable-err-content">
          <div className="runnable-err-message">
            {/* eslint-disable-next-line @eslint-react/dom-no-dangerously-set-innerhtml -- markdown-it renders the error message with HTML disabled */}
            <span dangerouslySetInnerHTML={{ __html: formattedMessage(err.message) }} />
            <DocsUrl url={err.docsUrl} title={err.docsUrlTitle} />
            {err.triggerAction && <TriggerAction triggerAction={err.triggerAction} />}
          </div>
          {codeFrame && <ErrorCodeFrame codeFrame={codeFrame} />}
          {err.stack && (
            <Collapsible
              header={_header}
              hideExpander={true}
              headerClass="runnable-err-stack-expander"
              headerExtras={(
                <FlashOnClick onClick={_onPrint} message="Printed output to your console">
                  <div
                    className="runnable-err-print"
                    onKeyDown={onEnterOrSpace(() => events.emit('show:error', { err, groupLevel, testId, commandId }))}
                    role="button"
                    tabIndex={0}
                  >
                    <div tabIndex={-1}><TerminalIcon /> <span>Print to console</span></div>
                  </div>
                </FlashOnClick>
              )}
              contentClass="runnable-err-stack-trace"
            >
              <ErrorStack err={err} />
            </Collapsible>
          )}
        </div>
      </div>
    </div>
  )
}

TestError.displayName = 'TestError'

export default observer(TestError)
