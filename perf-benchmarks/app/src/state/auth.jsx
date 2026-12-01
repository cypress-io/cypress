import { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../lib/api.js'

const AuthContext = createContext(null)

export function AuthProvider ({ children }) {
  const [state, setState] = useState({ status: 'loading', user: null })
  // Bumped by every sign-in or sign-out, so a session check that was already in
  // flight (for example GET /api/auth/me on page load while the SSO callback
  // signs in) can't overwrite the newer state when it resolves.
  const version = useRef(0)

  const apply = useCallback((user) => {
    version.current++
    setState({ status: 'ready', user })
  }, [])

  const refresh = useCallback(async () => {
    const started = version.current
    let user = null

    try {
      user = (await api('/api/auth/me')).user
    } catch {
      user = null
    }

    if (version.current === started) setState({ status: 'ready', user })
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  const value = useMemo(() => ({
    ...state,
    refresh,
    setUser: apply,
    async login (email, password, remember) {
      const { user } = await api('/api/auth/login', { method: 'POST', body: { email, password, remember } })

      apply(user)

      return user
    },
    // `onSignedOut` runs in the same transition as clearing the user. The router
    // navigates in a transition (v7_startTransition), so a navigation started
    // there commits together with the signed-out state; otherwise RequireAuth
    // renders first and its redirect to /login replaces the new entry.
    async logout (onSignedOut) {
      try {
        await api('/api/auth/logout', { method: 'POST' })
      } finally {
        startTransition(() => {
          apply(null)
          onSignedOut?.()
        })
      }
    },
  }), [state, refresh, apply])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export const useAuth = () => useContext(AuthContext)
