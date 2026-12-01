import { useMemo, useState } from 'react'
import clsx from 'clsx'
import * as styles from './NotificationPreferences.module.css'

export type Channel = 'email' | 'sms' | 'push'
export type Frequency = 'instant' | 'daily' | 'weekly'

export interface Preferences {
  channels: Record<Channel, boolean>
  frequency: Frequency
  quietHours: { from: string, to: string } | null
}

const CHANNELS: Array<{ key: Channel, label: string, hint: string }> = [
  { key: 'email', label: 'Email', hint: 'Order updates and weekly reports' },
  { key: 'sms', label: 'SMS', hint: 'Delivery alerts to +1 (555) 014-2290' },
  { key: 'push', label: 'Push', hint: 'Fernhill mobile app on 2 devices' },
]

const FREQUENCIES: Array<{ value: Frequency, label: string }> = [
  { value: 'instant', label: 'Instant' },
  { value: 'daily', label: 'Daily digest' },
  { value: 'weekly', label: 'Weekly digest' },
]

const HOURS = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, '0')}:00`)

export const defaultPreferences: Preferences = {
  channels: { email: true, sms: false, push: true },
  frequency: 'daily',
  quietHours: null,
}

export function describePreferences (prefs: Preferences): string {
  const channels = CHANNELS.filter((channel) => prefs.channels[channel.key]).map((channel) => channel.label)
  const frequency = FREQUENCIES.find((option) => option.value === prefs.frequency)?.label ?? prefs.frequency
  const quiet = prefs.quietHours ? ` · Quiet ${prefs.quietHours.from}–${prefs.quietHours.to}` : ''

  return `${channels.length ? channels.join(', ') : 'No channels'} · ${frequency}${quiet}`
}

interface NotificationPreferencesProps {
  initial?: Preferences
  onSave?: (prefs: Preferences) => void
}

export function NotificationPreferences ({ initial = defaultPreferences, onSave }: NotificationPreferencesProps) {
  const [saved, setSaved] = useState<Preferences>(initial)
  const [draft, setDraft] = useState<Preferences>(initial)
  const [quietFrom, setQuietFrom] = useState(initial.quietHours?.from ?? '22:00')
  const [quietTo, setQuietTo] = useState(initial.quietHours?.to ?? '07:00')
  const [status, setStatus] = useState<string | null>(null)

  const current: Preferences = useMemo(() => ({
    ...draft,
    quietHours: draft.quietHours ? { from: quietFrom, to: quietTo } : null,
  }), [draft, quietFrom, quietTo])

  const dirty = JSON.stringify(current) !== JSON.stringify(saved)
  const noChannels = !Object.values(current.channels).some(Boolean)

  const update = (patch: Partial<Preferences>) => {
    setDraft((value) => ({ ...value, ...patch }))
    setStatus(null)
  }

  const save = () => {
    setSaved(current)
    setStatus('Preferences saved')
    onSave?.(current)
  }

  const reset = () => {
    setDraft(saved)
    setQuietFrom(saved.quietHours?.from ?? '22:00')
    setQuietTo(saved.quietHours?.to ?? '07:00')
    setStatus(null)
  }

  return (
    <section className={styles.panel} aria-labelledby="prefs-title">
      <h2 id="prefs-title" className={styles.title}>Notification preferences</h2>
      <p className={styles.saved} data-test="prefs-summary">{describePreferences(saved)}</p>

      <fieldset className={styles.group}>
        <legend>Channels</legend>
        {CHANNELS.map((channel) => (
          <label key={channel.key} className={styles.option}>
            <input
              type="checkbox"
              checked={draft.channels[channel.key]}
              onChange={(event) => update({ channels: { ...draft.channels, [channel.key]: event.target.checked } })}
              data-test={`prefs-channel-${channel.key}`}
            />
            <span>
              <strong>{channel.label}</strong>
              <small className={styles.hint}>{channel.hint}</small>
            </span>
          </label>
        ))}
        {noChannels && <p className={styles.warning} role="alert" data-test="prefs-warning">Turn on at least one channel</p>}
      </fieldset>

      <label className={styles.field}>
        Frequency
        <select value={draft.frequency} onChange={(event) => update({ frequency: event.target.value as Frequency })} data-test="prefs-frequency">
          {FREQUENCIES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>

      <label className={styles.option}>
        <input
          type="checkbox"
          checked={draft.quietHours !== null}
          onChange={(event) => update({ quietHours: event.target.checked ? { from: quietFrom, to: quietTo } : null })}
          data-test="prefs-quiet-toggle"
        />
        Pause notifications overnight
      </label>

      {draft.quietHours && (
        <div className={styles.quiet}>
          <label className={styles.field}>
            From
            <select value={quietFrom} onChange={(event) => setQuietFrom(event.target.value)} data-test="prefs-quiet-from">
              {HOURS.map((hour) => <option key={hour} value={hour}>{hour}</option>)}
            </select>
          </label>
          <label className={styles.field}>
            To
            <select value={quietTo} onChange={(event) => setQuietTo(event.target.value)} data-test="prefs-quiet-to">
              {HOURS.map((hour) => <option key={hour} value={hour}>{hour}</option>)}
            </select>
          </label>
        </div>
      )}

      <footer className={styles.actions}>
        <button type="button" className={clsx(styles.button, styles.primary)} disabled={!dirty || noChannels} onClick={save} data-test="prefs-save">
          Save
        </button>
        <button type="button" className={styles.button} disabled={!dirty} onClick={reset} data-test="prefs-reset">
          Reset
        </button>
        {status && <span className={styles.status} role="status" data-test="prefs-status">{status}</span>}
      </footer>
    </section>
  )
}
