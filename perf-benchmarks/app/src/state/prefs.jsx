import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { formatMoney, RATES } from '../lib/format.js'
import { readJson, writeJson } from '../lib/hooks.js'

export const PREFS_KEY = 'fh_prefs'
export const DEFAULT_PREFS = { theme: 'system', currency: 'USD', compact: false }
export const THEMES = ['light', 'dark', 'system']
export const CURRENCIES = Object.keys(RATES)

const PrefsContext = createContext(null)

function readPrefs () {
  const raw = readJson(window.localStorage, PREFS_KEY, {})

  return {
    theme: THEMES.includes(raw?.theme) ? raw.theme : DEFAULT_PREFS.theme,
    currency: CURRENCIES.includes(raw?.currency) ? raw.currency : DEFAULT_PREFS.currency,
    compact: raw?.compact === true,
  }
}

export function PrefsProvider ({ children }) {
  const [prefs, setPrefs] = useState(readPrefs)

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', prefs.theme)
    document.documentElement.classList.remove('compact-pending')
    document.body.classList.toggle('compact', prefs.compact)
  }, [prefs])

  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === PREFS_KEY || e.key === null) setPrefs(readPrefs())
    }

    window.addEventListener('storage', onStorage)

    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const value = useMemo(() => ({
    ...prefs,
    update (patch) {
      const next = { ...prefs, ...patch }

      writeJson(window.localStorage, PREFS_KEY, next)
      setPrefs(next)
    },
    formatPrice: (usd) => formatMoney(usd, prefs.currency),
  }), [prefs])

  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>
}

export const usePrefs = () => useContext(PrefsContext)
