import cs from 'classnames'
import _ from 'lodash'
import { observer } from 'mobx-react'
import React, { useMemo } from 'react'

import appState from '../lib/app-state'
import type { Events } from '../lib/events'
import events from '../lib/events'
import Test from '../test/test'
import Collapsible from '../collapsible/collapsible'

import type SuiteModel from './suite-model'
import type TestModel from '../test/test-model'

import { IconChevronDownMedium, IconChevronRightMedium, IconObjectStackFailed, IconObjectStackPassed, IconObjectStackQueued, IconObjectStackRunning, IconObjectStackSkipped } from '@cypress-design/react-icon'
import type { RunnableArray } from './runnables-store'
import { CreateNewTestButton } from '../header/CreateNewTestButton'

// should only show connection dots if the current runnable is a test and the next runnable is a test and is not the last runnable
export const shouldShowConnectionDots = (runnables: RunnableArray, runnable: SuiteModel | TestModel, runnableIndex: number) => {
  return runnable.type === 'test' && runnableIndex !== runnables.length - 1 && runnables[runnableIndex + 1].type === 'test'
}

interface SuiteProps {
  eventManager?: Events
  model: SuiteModel
  studioEnabled: boolean
  spec?: Cypress.Cypress['spec']
}

const headerIconDefaultProps = {
  className: 'header-icon',
}

const headerIconStyle = {
  marginTop: '1px',
}

const SuiteHeaderIcon = ({ isOpen, state }: { isOpen: boolean, state: SuiteModel['state'] }) => {
  let headerIcon

  switch (state) {
    case 'active':
      headerIcon = <IconObjectStackRunning {...headerIconDefaultProps} fillColor="gray-900" strokeColor="gray-500" style={headerIconStyle} />
      break
    case 'passed':
      headerIcon = <IconObjectStackPassed {...headerIconDefaultProps} fillColor="gray-900" strokeColor="gray-500" secondaryStrokeColor="jade-400" style={headerIconStyle} />
      break
    case 'failed':
      headerIcon = <IconObjectStackFailed {...headerIconDefaultProps} fillColor="gray-900" strokeColor="gray-500" secondaryStrokeColor="red-400" style={headerIconStyle} />
      break
    case 'pending':
      headerIcon = <IconObjectStackSkipped {...headerIconDefaultProps} fillColor="gray-900" strokeColor="gray-500" style={headerIconStyle} />
      break
    case 'processing':
      headerIcon = <IconObjectStackQueued {...headerIconDefaultProps} fillColor="gray-900" strokeColor="gray-500" style={headerIconStyle} />
      break
    default:
      headerIcon = <></>
      break
  }

  return (
    <>
      {isOpen ? <IconChevronDownMedium className="header-collapsible-indicator" strokeColor="gray-700" style={headerIconStyle} /> : <IconChevronRightMedium size="16" className="header-collapsible-indicator" strokeColor="gray-700" style={headerIconStyle} />}
      {headerIcon}
    </>
  )
}

interface SuiteHeaderProps {
  isOpen: boolean
  model: SuiteModel
  studioEnabled: boolean
  spec?: Cypress.Cypress['spec']
}

// An observer of its own, since Collapsible renders it and isn't one
const SuiteHeader: React.FC<SuiteHeaderProps> = observer(({ isOpen, model, studioEnabled, spec }) => {
  return (
    <>
      <div className="runnable-and-suite-header-icon">
        <SuiteHeaderIcon isOpen={isOpen} state={model.state} />
      </div>
      <span className="runnable-title">{model.title}</span>
      {(studioEnabled && !appState.studioActive && spec?.relative !== '__all') && (
        <>
          <CreateNewTestButton suiteId={model.id} dataCy="create-new-test-from-suite" />
          <span className="button-hover-shadow" />
        </>
      )}
    </>
  )
})

SuiteHeader.displayName = 'SuiteHeader'

const Suite: React.FC<SuiteProps> = observer(({ eventManager = events, model, studioEnabled, spec }: SuiteProps) => {
  const renderHeader = (isOpen: boolean) => <SuiteHeader isOpen={isOpen} model={model} studioEnabled={studioEnabled} spec={spec} />

  const runnablesList = useMemo(() => (
    <ul className="runnables">
      {_.map(model.children, (runnable, index) => {
        return (
          <Runnable
            key={runnable.id}
            model={runnable}
            studioEnabled={studioEnabled}
            shouldShowConnectingDots={shouldShowConnectionDots(model.children, runnable, index)}
            spec={spec}
          />
        )
      })}
    </ul>
  ), [model.children, studioEnabled, spec])

  return (
    // we don't want to show the collapsible if there are no tests in the suite
    model.children && !model.children.some((c) => c.type === 'test') ? runnablesList : (
      <Collapsible
        renderHeader={renderHeader}
        headerClass="runnable-wrapper"
        headerStyle={{}}
        hideExpander
        contentClass="runnables-region"
        isOpen
      >
        {runnablesList}
      </Collapsible>
    )
  )
})

Suite.displayName = 'Suite'

interface RunnableComponentProps {
  model: TestModel | SuiteModel
  studioEnabled: boolean
  shouldShowConnectingDots: boolean
  spec?: Cypress.Cypress['spec']
}

// NOTE: some of the driver tests dig into the React instance for this component
// in order to mess with its internal state. converting it to a functional
// component breaks that, so it needs to stay a Class-based component or
// else the driver tests need to be refactored to support it being functional
const Runnable: React.FC<RunnableComponentProps> = observer(({ model, studioEnabled, shouldShowConnectingDots, spec }) => {
  return (
    <>
      <li
        className={cs(`${model.type} runnable runnable-${model.state}`, {
          'runnable-retried': model.hasRetried,
          'last-test-margin-bottom': model.type === 'test' && !shouldShowConnectingDots,
        })}
        data-model-state={model.state}
      >
        {model.type === 'test'
          ? <Test model={model as TestModel} studioEnabled={studioEnabled} spec={spec} />
          : (
            <Suite
              model={model as SuiteModel}
              studioEnabled={studioEnabled}
              spec={spec}
            />
          )}
      </li>
      {shouldShowConnectingDots && <div className="runnable-dotted-line" />}
    </>
  )
})

Runnable.displayName = 'Runnable'

export default Runnable
