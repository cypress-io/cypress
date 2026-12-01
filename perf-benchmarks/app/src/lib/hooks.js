import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api.js'

export function useTitle (title) {
  useEffect(() => {
    document.title = title ? `${title} · Fernhill Outfitters` : 'Fernhill Outfitters · Gear for every trail'
  }, [title])
}

export function useDebouncedValue (value, delay) {
  const [debounced, setDebounced] = useState(value)

  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay)

    return () => clearTimeout(id)
  }, [value, delay])

  return debounced
}

export function useOnClickOutside (ref, handler, active = true) {
  const saved = useRef(handler)
  saved.current = handler

  useEffect(() => {
    if (!active) return

    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) saved.current(e)
    }

    document.addEventListener('mousedown', onDown)

    return () => document.removeEventListener('mousedown', onDown)
  }, [ref, active])
}

export function readJson (storage, key, fallback) {
  try {
    const raw = storage.getItem(key)

    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

export function writeJson (storage, key, value) {
  try {
    storage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage can be full or disabled; the in-memory state still works.
  }
}

// Only same-app paths are allowed as post-login destinations.
export function safeNext (next, fallback = '/account') {
  return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') ? next : fallback
}

export function ssoOrigin () {
  return window.__FH_CONFIG__?.ssoOrigin ?? `http://127.0.0.1:${Number(window.location.port || 80) + 1}`
}

// GET a JSON resource. `reload()` fetches again; responses for a URL that has
// since changed are ignored.
export function useLoad (url) {
  const [state, setState] = useState({ status: url ? 'loading' : 'idle', data: null, error: null })

  const load = useCallback(() => {
    if (!url) return undefined

    let stale = false

    setState((s) => ({ status: 'loading', data: s.data, error: null }))
    api(url)
      .then((data) => !stale && setState({ status: 'ready', data, error: null }))
      .catch((error) => !stale && setState({ status: 'error', data: null, error }))

    return () => { stale = true }
  }, [url])

  useEffect(() => load(), [load])

  return { ...state, reload: load, setData: (data) => setState({ status: 'ready', data, error: null }) }
}

export const slugifyOption = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
