import { toRaw } from 'vue'
import type { RouteLocationNormalizedLoaded, Router } from 'vue-router'
import type { AppRoute, HostRouter } from './HostContext'

function toAppRoute (location: RouteLocationNormalizedLoaded): AppRoute {
  return {
    name: typeof location.name === 'string' ? location.name : null,
    path: location.path,
    fullPath: location.fullPath,
    hash: location.hash,
    params: { ...location.params },
    query: { ...location.query },
  }
}

function createVueRouterHost (router: Router): HostRouter {
  let lastLocation: RouteLocationNormalizedLoaded | undefined
  let lastRoute: AppRoute | undefined

  return {
    subscribe: (onChange) => router.afterEach(() => onChange()),
    getCurrentRoute: () => {
      const location = toRaw(router.currentRoute.value)

      if (location !== lastLocation || !lastRoute) {
        lastLocation = location
        lastRoute = toAppRoute(location)
      }

      return lastRoute
    },
    push: async (to) => {
      await router.push(to)
    },
    replace: async (to) => {
      await router.replace(to)
    },
  }
}

// One adapter per router, so every island on a page shares its route snapshot
const hosts = new WeakMap<Router, HostRouter>()

export function getVueRouterHost (router: Router): HostRouter {
  let host = hosts.get(router)

  if (!host) {
    host = createVueRouterHost(router)
    hosts.set(router, host)
  }

  return host
}
