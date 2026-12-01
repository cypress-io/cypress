import { useState } from 'react'
import { useTitle } from '../../lib/hooks.js'
import { formatMoney } from '../../lib/format.js'
import { CURRENCIES, THEMES, usePrefs } from '../../state/prefs.jsx'

const THEME_LABELS = { light: 'Light', dark: 'Dark', system: 'Match my system' }
const CURRENCY_LABELS = { USD: 'US dollar (USD)', EUR: 'Euro (EUR)', GBP: 'British pound (GBP)' }

export function Preferences () {
  useTitle('Preferences')

  const prefs = usePrefs()
  const [saved, setSaved] = useState(false)

  const change = (patch) => {
    prefs.update(patch)
    setSaved(true)
  }

  return (
    <form className="card-section" data-test="prefs-form" onSubmit={(e) => e.preventDefault()}>
      <h2>Preferences</h2>
      <p className="muted">Saved on this device. <span className="field-success" aria-live="polite" data-test="prefs-saved">{saved ? 'Preferences saved' : ''}</span></p>
      <fieldset className="filter-group">
        <legend>Theme</legend>
        {THEMES.map((t) => (
          <label key={t} className="checkbox">
            <input type="radio" name="theme" value={t} checked={prefs.theme === t} onChange={() => change({ theme: t })} data-test={`prefs-theme-${t}`} />
            {THEME_LABELS[t]}
          </label>
        ))}
      </fieldset>
      <div className="field">
        <label htmlFor="prefs-currency">Currency</label>
        <select id="prefs-currency" value={prefs.currency} onChange={(e) => change({ currency: e.target.value })} data-test="prefs-currency">
          {CURRENCIES.map((c) => <option key={c} value={c}>{CURRENCY_LABELS[c]}</option>)}
        </select>
        <p className="field-hint">Prices are charged in US dollars. Example: <span data-test="prefs-currency-example">{formatMoney(100, prefs.currency)}</span> for a $100.00 item.</p>
      </div>
      <label className="checkbox">
        <input type="checkbox" checked={prefs.compact} onChange={(e) => change({ compact: e.target.checked })} data-test="prefs-compact" />
        Compact mode (denser lists and smaller cards)
      </label>
    </form>
  )
}
