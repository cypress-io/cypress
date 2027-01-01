import { createContext } from 'react'

type AppRouteParams = Record<string, string | string[]>

type AppRouteQuery = Record<string, string | null | (string | null)[]>

export interface AppRoute {
  name: string | null
  path: string
  fullPath: string
  hash: string
  params: AppRouteParams
  query: AppRouteQuery
}

export type AppRouteTarget =
  | string
  | { path: string, query?: AppRouteQuery, hash?: string }
  | { name: string, params?: AppRouteParams, query?: AppRouteQuery, hash?: string }

export interface HostRouter {
  /** Calls `onChange` after every navigation, and returns a function that stops it. */
  subscribe: (onChange: () => void) => () => void
  /** Returns the same object until the route changes, as `useSyncExternalStore` requires. */
  getCurrentRoute: () => AppRoute
  push: (to: AppRouteTarget) => Promise<void>
  replace: (to: AppRouteTarget) => Promise<void>
}

/**
 * The app services React code reaches through hooks rather than importing them,
 * so that the implementation behind each hook can change without touching its
 * callers, and tests can render a component with fakes.
 */
export interface HostServices {
  /** `null` in an app without a router, such as Launchpad. */
  router: HostRouter | null
}

/** `ReactIsland` provides this. Tests can render `HostContext.Provider` with fakes. */
export const HostContext = createContext<HostServices | null>(null)
