import { useContext, useMemo, useSyncExternalStore } from 'react'
import { HostContext } from './HostContext'
import type { AppRoute, HostRouter } from './HostContext'

function useHostRouter (hookName: string): HostRouter {
  const host = useContext(HostContext)

  if (!host) {
    throw new Error(`${hookName}() was called outside a React island. Render the component with ReactIsland or defineReactIsland from @packages/frontend-shared/src/react-island, or wrap it in HostContext.Provider in a test.`)
  }

  if (!host.router) {
    throw new Error(`${hookName}() needs the app's router, and this app has none. Launchpad has no router, so a component that navigates or reads the route can only render in @packages/app.`)
  }

  return host.router
}

/** The current route. The component re-renders after each navigation that changes it. */
export function useAppRoute (): AppRoute {
  const router = useHostRouter('useAppRoute')

  return useSyncExternalStore(router.subscribe, router.getCurrentRoute)
}

export function useAppNavigate (): Pick<HostRouter, 'push' | 'replace'> {
  const router = useHostRouter('useAppNavigate')

  return useMemo(() => ({ push: router.push, replace: router.replace }), [router])
}
