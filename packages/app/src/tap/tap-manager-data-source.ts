import type { FoundSpec } from '@packages/types'

import { posixify } from '../paths'
import { getAutIframeModel } from '../runner'
import { useSnapshotStore } from '../runner/snapshot-store'
import { useAutStore } from '../store'
import type { PinSnapshotProps, PinSnapshotRunner, TapElementSelectorSource, TapTestsRunner } from './types'

// Below the CLI's default 30s call timeout, so a pin that can't be drawn fails with its reason
const SNAPSHOT_SHOWN_TIMEOUT_MS = 10_000

// The runner-page event manager, reached through the app's own window binding —
// never `window.Cypress`, which is the outer driver in cypress-in-cypress.
const eventManager = () => {
  try {
    return window.getEventManager?.()
  } catch {
    return undefined
  }
}

export const tapManagerDataSource = {
  getRunner (): TapTestsRunner | undefined {
    try {
      // Both a throw and undefined here mean there is no run to read yet.
      const em = eventManager()
      const runner = em?.getCypress()?.runner

      if (!em || !runner) {
        return undefined
      }

      // A runner exists from the moment its spec is installed, but holds no test
      // state until mocha starts it — and `runComplete` still describes the
      // previous run until then. The driver's start time is the one signal that
      // belongs to this runner alone, so gate on it: a readable run is a started
      // one, and every command reports the run it names.
      if (runner.getStartTime() == null) {
        return undefined
      }

      return {
        getAllTestStates: runner.getAllTestStates,
        getAllTestsSummary: runner.getAllTestsSummary,
        getTestState: runner.getTestState,
        getSerializedConsolePropsForLog: runner.getSerializedConsolePropsForLog,
        isRunComplete: () => em.runComplete,
        getStartTime: runner.getStartTime,
      }
    } catch {
      return undefined
    }
  },

  getSnapshotRunner (): PinSnapshotRunner | undefined {
    try {
      return eventManager()?.getCypress()?.runner
    } catch {
      return undefined
    }
  },

  getActiveSpecRelative (): string | undefined {
    try {
      const relative = eventManager()?.getCypress()?.spec?.relative

      // POSIX-normalize so status reports the same path shape the specs and run
      // commands emit; spec.relative is OS-native (backslashes on Windows).
      return relative !== undefined ? posixify(relative) : undefined
    } catch {
      return undefined
    }
  },

  getRunnableSpecs (): FoundSpec[] {
    return (window.__RUN_MODE_SPECS__ ?? []) as FoundSpec[]
  },

  getElementSelectorSource (): TapElementSelectorSource | undefined {
    try {
      const autDocument = (getAutIframeModel() as unknown as { _document (): Document | undefined })._document()
      const elementSelector = eventManager()?.getCypress()?.ElementSelector

      if (!autDocument || !elementSelector) {
        return undefined
      }

      return {
        find: (selector) => autDocument.querySelectorAll(selector),
        getSelector: (element) => elementSelector._getSelector(window.UnifiedRunner.CypressJQuery(element)),
      }
    } catch {
      return undefined
    }
  },

  isRunning (): boolean {
    try {
      return useAutStore().isRunning
    } catch {
      return false
    }
  },

  // The spec's own build failure, as the app shows it over the AUT. Cleared at
  // the start of every run, so it always belongs to the spec now selected.
  getScriptError (): string | undefined {
    try {
      return useAutStore().scriptError?.error
    } catch {
      return undefined
    }
  },

  // When that build failure was reported, as an ISO timestamp.
  getScriptErrorTime (): string | undefined {
    try {
      return useAutStore().scriptErrorAt ?? undefined
    } catch {
      return undefined
    }
  },

  // Why the spec threw while it was loading, such as a component spec that failed to
  // compile. The runner still reports a run for it, with a failing test it generates
  // for the error. Cleared at the start of every run, like the build failure.
  getSpecLoadError (): string | undefined {
    try {
      return useAutStore().specLoadError ?? undefined
    } catch {
      return undefined
    }
  },

  pinSnapshot (props: PinSnapshotProps, index: number, testId: string, logId: string): void {
    eventManager()?.localBus.emit('pin:snapshot', props)

    if (index !== 0) {
      tapManagerDataSource.changeSnapshotState(index)
    }

    eventManager()?.snapshotPinned(testId, logId)
  },

  // The command whose snapshot the app is showing, however it came to be pinned:
  // the snapshot store is where the tap pin command and a click on a command in
  // the reporter both land.
  getPinnedSnapshot (): { testId: string, logId: string, index: number } | undefined {
    try {
      const store = useSnapshotStore()

      if (!store.isSnapshotPinned) {
        return undefined
      }

      const { id, testId } = store.snapshotProps ?? {}

      if (id === undefined || testId === undefined) {
        return undefined
      }

      return { testId, logId: id, index: store.snapshot?.stateIndex ?? 0 }
    } catch {
      return undefined
    }
  },

  changeSnapshotState (index: number): void {
    try {
      useSnapshotStore().changeState(index, getAutIframeModel())
    } catch {
      // No store/iframe in this context — nothing to switch.
    }
  },

  async unpinSnapshot (): Promise<void> {
    eventManager()?.snapshotUnpinned()

    // The app puts the live page back on its next task
    await new Promise((resolve) => setTimeout(resolve))
  },

  // Why the snapshot isn't shown, if it isn't. The experimental driver fetches a
  // snapshot before drawing it, so until then the AUT area still shows what it
  // showed before the pin.
  async waitForSnapshotShown (): Promise<string | undefined> {
    let autIframe: ReturnType<typeof getAutIframeModel>

    try {
      autIframe = getAutIframeModel()
    } catch {
      // No AUT iframe in this context — nothing is being drawn.
      return undefined
    }

    return autIframe.snapshotSettled(SNAPSHOT_SHOWN_TIMEOUT_MS)
  },
}
