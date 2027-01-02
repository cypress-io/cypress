/** @jsxImportSource react */
import { Component } from 'react'
import type { ReactNode } from 'react'
import { useAppNavigate, useAppRoute } from '../navigation'
import { HostContext } from '../HostContext'
import type { AppRouteTarget, HostRouter } from '../HostContext'

export interface RouteProbeProps {
  pushTo?: AppRouteTarget
  replaceTo?: AppRouteTarget
  onRender?: () => void
}

export function RouteProbe ({ pushTo, replaceTo, onRender }: RouteProbeProps) {
  const route = useAppRoute()
  const navigate = useAppNavigate()

  onRender?.()

  return (
    <section data-cy="react-route">
      <p data-cy="react-route-name">{route.name ?? 'unnamed'}</p>
      <p data-cy="react-route-path">{route.path}</p>
      <p data-cy="react-route-full-path">{route.fullPath}</p>
      <p data-cy="react-route-params">{JSON.stringify(route.params)}</p>
      <p data-cy="react-route-query">{JSON.stringify(route.query)}</p>
      {pushTo && <button type="button" onClick={() => navigate.push(pushTo)}>Push from React</button>}
      {replaceTo && <button type="button" onClick={() => navigate.replace(replaceTo)}>Replace from React</button>}
    </section>
  )
}

function NavigateProbe () {
  useAppNavigate()

  return <p>Navigation is available</p>
}

interface ShowErrorState {
  message: string | null
}

class ShowError extends Component<{ children: ReactNode }, ShowErrorState> {
  state: ShowErrorState = { message: null }

  static getDerivedStateFromError (error: Error): ShowErrorState {
    return { message: error.message }
  }

  render () {
    return this.state.message === null
      ? this.props.children
      : <p data-cy="react-error">{this.state.message}</p>
  }
}

export function RouteProbeWithHost ({ router, ...probeProps }: RouteProbeProps & { router: HostRouter }) {
  return (
    <HostContext.Provider value={{ router }}>
      <RouteProbe {...probeProps} />
    </HostContext.Provider>
  )
}

export function GuardedRouteProbe () {
  return <ShowError><RouteProbe /></ShowError>
}

export function GuardedNavigateProbe () {
  return <ShowError><NavigateProbe /></ShowError>
}

export function GuardedRouteProbeWithoutHost () {
  return (
    <HostContext.Provider value={null}>
      <GuardedRouteProbe />
    </HostContext.Provider>
  )
}
