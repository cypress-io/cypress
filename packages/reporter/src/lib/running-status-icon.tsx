import cs from 'classnames'
import React from 'react'

import RunningIconX8 from '@packages/frontend-shared/src/assets/icons/status-running_x8.svg'
import RunningIconX12 from '@packages/frontend-shared/src/assets/icons/status-running_x12.svg'
import RunningIconX16 from '@packages/frontend-shared/src/assets/icons/status-running_x16.svg'

const ICONS = {
  '8': RunningIconX8,
  '12': RunningIconX12,
  '16': RunningIconX16,
}

interface Props extends React.SVGProps<SVGSVGElement> {
  size?: keyof typeof ICONS
}

// The design system's running icons spin with an SMIL <animate>, which makes
// Chrome restyle and repaint the whole tab, the app under test included, on
// every frame while a test runs. This draws the same icon still and turns it
// with a CSS transform, which the compositor animates off the main thread.
export const RunningStatusIcon: React.FC<Props> = ({ size = '16', className, ref, ...rest }) => {
  const Icon = ICONS[size]

  return <Icon {...rest} className={cs('running-status-icon', className)} />
}
