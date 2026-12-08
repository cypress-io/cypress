import { observer } from 'mobx-react'
import React from 'react'

import type { TestState } from '@packages/types'
import { IconStatusFailedSimple, IconStatusPassedSimple, IconStatusQueuedOutline, IconStatusQueuedSimple, IconStatusSkippedOutline, IconStatusSkippedSimple } from '@cypress-design/react-icon'
import { RunningStatusIcon } from './running-status-icon'

interface Props extends React.SVGProps<SVGSVGElement> {
  state: TestState
  iconSize?: '8' | '12' | '16'
}

const StateIcon: React.FC<Props> = observer((props: Props) => {
  const { state, ref, iconSize, ...rest } = props

  if (state === 'active') {
    return <RunningStatusIcon {...rest} size={iconSize || '16'} />
  }

  if (state === 'failed') {
    return (
      <IconStatusFailedSimple {...rest} size={iconSize || '16'} strokeColor='red-400' />
    )
  }

  if (state === 'passed') {
    return (
      <IconStatusPassedSimple {...rest} size={iconSize || '16'} strokeColor='jade-400' />
    )
  }

  // pending is really skipped
  if (state === 'pending') {
    return (
      iconSize === '8' ?
        <IconStatusSkippedSimple {...rest} size='8' strokeColor='gray-700' /> :
        <IconStatusSkippedOutline {...rest} size={iconSize || '16'} strokeColor='gray-700' />
    )
  }

  // processing is really queued
  if (state === 'processing') {
    return (
      iconSize === '8' ?
        <IconStatusQueuedSimple {...rest} size='8' strokeColor='gray-700' /> :
        <IconStatusQueuedOutline
          {...rest}
          size={iconSize || '16'}
          strokeColor="gray-700" />
    )
  }

  return (
    iconSize === '8' ?
      <IconStatusQueuedSimple {...rest} size='8' strokeColor='gray-700' /> :
      <IconStatusQueuedOutline
        {...rest}
        size={iconSize || '16'}
        strokeColor="gray-700" />
  )
})

StateIcon.displayName = 'StateIcon'

export default StateIcon
