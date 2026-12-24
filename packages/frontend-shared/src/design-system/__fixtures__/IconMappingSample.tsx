/** @jsxImportSource react */
import type { ReactElement } from 'react'
import {
  IconActionDelete,
  IconActionExport,
  IconActionRefresh,
  IconActionRestart,
  IconCheckmarkSolid,
  IconChevronDownLarge,
  IconDotOutlineLarge,
  IconDotOutlineSmall,
  IconLoading,
  IconObjectBook,
  IconObjectFolderDark,
  IconObjectFolderLight,
  IconStatusFailedSolid,
  IconStatusPassedSolid,
  IconStatusPlaceholderSimple,
  IconStatusQueuedOutline,
  IconStatusSeverityHigh,
  IconStatusSeverityLow,
  IconStatusSeverityMedium,
  IconTechnologyDragProject,
  IconTechnologyGitCommit,
  IconTechnologyInfinityLoop,
  IconTechnologyLockedProject,
  IconTechnologyNoInternet,
  IconTechnologyTerminal,
  IconTestingTypeComponentSolid,
  IconTestingTypeE2ESolid,
} from '@cypress-design/react-icon'

const icons = {
  'book_x16': <IconObjectBook size="16" strokeColor="indigo-500" fillColor="indigo-50" />,
  'chevron-down': <IconChevronDownLarge size="16" strokeColor="gray-300" />,
  'delete_x12': <IconActionDelete size="12" strokeColor="gray-400" />,
  'dot-outline-small': <IconDotOutlineSmall size="8" strokeColor="jade-400" fillColor="jade-400" />,
  'infinity-loop_x18': <IconTechnologyInfinityLoop size="20" strokeColor="indigo-500" />,
  'folder-outline_x24': <IconObjectFolderLight size="24" strokeColor="gray-500" fillColor="gray-50" />,
  'locked-project_x48': (
    <IconTechnologyLockedProject
      size="48"
      strokeColor="gray-500"
      fillColor="gray-100"
      secondaryStrokeColor="jade-400"
      secondaryFillColor="jade-200"
    />
  ),
  'testing-type-e2e-solid_x64': <IconTestingTypeE2ESolid size="64" strokeColor="indigo-500" fillColor="indigo-100" />,
  'action-restart_x16': <IconActionRestart size="16" strokeColor="gray-500" />,
  'circle-check_x24': <IconCheckmarkSolid size="24" strokeColor="jade-500" fillColor="jade-100" />,
  'export_x16': <IconActionExport size="16" strokeColor="gray-500" secondaryStrokeColor="gray-500" />,
  'failed-solid_x16': <IconStatusFailedSolid size="16" strokeColor="red-400" />,
  'folder_x16': <IconObjectFolderDark size="16" strokeColor="gray-200" fillColor="white" />,
  'loading_x16': <IconLoading size="16" strokeColor="indigo-400" fillColor="gray-100" />,
  'commit_x14': <IconTechnologyGitCommit size="16" strokeColor="gray-500" fillColor="gray-100" />,
  'dot-solid_x4': <IconStatusPlaceholderSimple size="4" strokeColor="gray-200" />,
  'drag-project_x80': (
    <IconTechnologyDragProject size="48" strokeColor="indigo-500" fillColor="indigo-200" secondaryStrokeColor="indigo-500" />
  ),
  'grommet_x16': <IconDotOutlineLarge size="8" strokeColor="jade-400" fillColor="jade-400" />,
  'no-internet_x48': <IconTechnologyNoInternet size="48" strokeColor="gray-500" />,
  'rate-high_x16': <IconStatusSeverityHigh size="16" />,
  'rate-low_x16': <IconStatusSeverityLow size="16" />,
  'rate-medium_x16': <IconStatusSeverityMedium size="16" />,
  'refresh_x16': <IconActionRefresh size="16" viewBox="0 0 14 14" strokeColor="gray-500" />,
  'status-download-done_x24': <IconStatusPassedSolid size="24" strokeColor="jade-400" />,
  'status-download-pending_x24': <IconStatusQueuedOutline size="24" strokeColor="gray-300" />,
  'terminal_x16': <IconTechnologyTerminal size="16" strokeColor="gray-500" />,
  'testing-type-component-solid_x24': <IconTestingTypeComponentSolid size="24" strokeColor="teal-600" fillColor="jade-300" />,
} satisfies Record<string, ReactElement>

export type MappedCyIcon = keyof typeof icons

export function IconMappingSample ({ cyIcon }: { cyIcon: MappedCyIcon }) {
  return icons[cyIcon]
}
