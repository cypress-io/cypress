import type { FunctionalComponent, SVGAttributes } from 'vue'
import CyActionRestart from '~icons/cy/action-restart_x16'
import CyBook from '~icons/cy/book_x16'
import CyChevronDown from '~icons/cy/chevron-down'
import CyCircleCheck from '~icons/cy/circle-check_x24'
import CyCommit from '~icons/cy/commit_x14'
import CyDelete from '~icons/cy/delete_x12'
import CyDotOutlineSmall from '~icons/cy/dot-outline-small'
import CyDotSolid from '~icons/cy/dot-solid_x4'
import CyDragProject from '~icons/cy/drag-project_x80'
import CyExport from '~icons/cy/export_x16'
import CyFailedSolid from '~icons/cy/failed-solid_x16'
import CyFolderOutline from '~icons/cy/folder-outline_x24'
import CyFolder from '~icons/cy/folder_x16'
import CyGrommet from '~icons/cy/grommet_x16'
import CyInfinityLoop from '~icons/cy/infinity-loop_x18'
import CyLoading from '~icons/cy/loading_x16'
import CyLockedProject from '~icons/cy/locked-project_x48'
import CyNoInternet from '~icons/cy/no-internet_x48'
import CyRateHigh from '~icons/cy/rate-high_x16'
import CyRateLow from '~icons/cy/rate-low_x16'
import CyRateMedium from '~icons/cy/rate-medium_x16'
import CyRefresh from '~icons/cy/refresh_x16'
import CyStatusDownloadDone from '~icons/cy/status-download-done_x24'
import CyStatusDownloadPending from '~icons/cy/status-download-pending_x24'
import CyTerminal from '~icons/cy/terminal_x16'
import CyTestingTypeComponentSolid from '~icons/cy/testing-type-component-solid_x24'
import CyTestingTypeE2ESolid from '~icons/cy/testing-type-e2e-solid_x64'
import { defineReactIsland } from '../react-island/defineReactIsland'
import { IconMappingSample } from './__fixtures__/IconMappingSample'
import type { MappedCyIcon } from './__fixtures__/IconMappingSample'

const IconMappingSampleIsland = defineReactIsland(IconMappingSample)

interface Sample {
  cyIcon: FunctionalComponent<SVGAttributes>
  cyClass: string
  reactSize: number
}

const samples: Record<MappedCyIcon, Sample> = {
  'book_x16': { cyIcon: CyBook, cyClass: 'icon-dark-indigo-500 icon-light-indigo-50', reactSize: 16 },
  'chevron-down': { cyIcon: CyChevronDown, cyClass: 'max-w-[16px] icon-dark-gray-300', reactSize: 16 },
  'delete_x12': { cyIcon: CyDelete, cyClass: 'h-[12px] w-[12px] icon-dark-gray-400', reactSize: 12 },
  'dot-outline-small': { cyIcon: CyDotOutlineSmall, cyClass: 'h-[8px] w-[8px] icon-dark-jade-400 icon-light-jade-400', reactSize: 8 },
  'infinity-loop_x18': { cyIcon: CyInfinityLoop, cyClass: 'h-[20px] w-[20px] icon-dark-indigo-500', reactSize: 20 },
  'folder-outline_x24': { cyIcon: CyFolderOutline, cyClass: 'icon-dark-gray-500 icon-light-gray-50', reactSize: 24 },
  'locked-project_x48': { cyIcon: CyLockedProject, cyClass: 'icon-dark-gray-500 icon-light-gray-100 icon-dark-secondary-jade-400 icon-light-secondary-jade-200', reactSize: 48 },
  'testing-type-e2e-solid_x64': { cyIcon: CyTestingTypeE2ESolid, cyClass: 'icon-dark-indigo-500 icon-light-indigo-100', reactSize: 64 },
  'action-restart_x16': { cyIcon: CyActionRestart, cyClass: 'icon-light-gray-500', reactSize: 16 },
  'circle-check_x24': { cyIcon: CyCircleCheck, cyClass: 'icon-dark-jade-100 icon-light-jade-500', reactSize: 24 },
  'export_x16': { cyIcon: CyExport, cyClass: 'icon-dark-gray-500', reactSize: 16 },
  'failed-solid_x16': { cyIcon: CyFailedSolid, cyClass: '', reactSize: 16 },
  'folder_x16': { cyIcon: CyFolder, cyClass: 'icon-dark-white icon-light-gray-200', reactSize: 16 },
  'loading_x16': { cyIcon: CyLoading, cyClass: 'icon-dark-indigo-400 icon-light-gray-100', reactSize: 16 },
  'commit_x14': { cyIcon: CyCommit, cyClass: '', reactSize: 16 },
  'dot-solid_x4': { cyIcon: CyDotSolid, cyClass: 'h-[4px] w-[4px] icon-light-gray-200', reactSize: 4 },
  'drag-project_x80': { cyIcon: CyDragProject, cyClass: 'h-[80px] w-[80px] icon-dark-indigo-500 icon-light-indigo-200', reactSize: 48 },
  'grommet_x16': { cyIcon: CyGrommet, cyClass: 'icon-dark-jade-400 icon-light-jade-400', reactSize: 8 },
  'no-internet_x48': { cyIcon: CyNoInternet, cyClass: 'h-[48px] w-[48px]', reactSize: 48 },
  'rate-high_x16': { cyIcon: CyRateHigh, cyClass: '', reactSize: 16 },
  'rate-low_x16': { cyIcon: CyRateLow, cyClass: '', reactSize: 16 },
  'rate-medium_x16': { cyIcon: CyRateMedium, cyClass: '', reactSize: 16 },
  'refresh_x16': { cyIcon: CyRefresh, cyClass: 'icon-dark-gray-500', reactSize: 16 },
  'status-download-done_x24': { cyIcon: CyStatusDownloadDone, cyClass: '', reactSize: 24 },
  'status-download-pending_x24': { cyIcon: CyStatusDownloadPending, cyClass: '', reactSize: 24 },
  'terminal_x16': { cyIcon: CyTerminal, cyClass: 'icon-dark-gray-500 icon-light-gray-100', reactSize: 16 },
  'testing-type-component-solid_x24': { cyIcon: CyTestingTypeComponentSolid, cyClass: 'icon-dark-teal-600 icon-light-jade-300', reactSize: 24 },
}

function isMappedCyIcon (name: string): name is MappedCyIcon {
  return name in samples
}

const names = Object.keys(samples).filter(isMappedCyIcon)

describe('cy icon mapping', () => {
  it('renders each React icon at its mapped size beside the cy icon it replaces', () => {
    cy.mount(() => (
      <ul class="p-[16px] text-[16px] text-gray-800">
        {names.map((name) => {
          const { cyIcon: CyIcon, cyClass } = samples[name]

          return (
            <li key={name} class="flex items-center">
              <span class="w-[210px]">{name}</span>
              <span class="w-[80px]"><CyIcon class={cyClass} /></span>
              <span data-cy={name}><IconMappingSampleIsland cyIcon={name} /></span>
            </li>
          )
        })}
      </ul>
    ))

    names.forEach((name) => {
      cy.get(`[data-cy="${name}"] svg`).should(($svg) => {
        const { width, height } = $svg[0].getBoundingClientRect()

        expect({ width, height }, name).to.deep.eq({ width: samples[name].reactSize, height: samples[name].reactSize })
      })
    })

    cy.percySnapshot()
  })
})
