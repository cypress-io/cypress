import { useMemo, useState } from 'react'
import clsx from 'clsx'
import { formatRelative } from '../../../utils/format'
import * as styles from './NotificationCenter.module.css'

export type NotificationKind = 'order' | 'mention' | 'report' | 'billing' | 'stock' | 'review'
type Tab = 'all' | 'unread' | 'mentions'

export interface AppNotification {
  id: string
  kind: NotificationKind
  message: string
  at: string
  read: boolean
}

export const startingNotifications: AppNotification[] = [
  { id: 'n1', kind: 'order', message: 'Order FH-1052 has shipped', at: '2026-11-01T09:40:00', read: false },
  { id: 'n2', kind: 'mention', message: 'Priya Raman mentioned you in “Q4 restock plan”', at: '2026-11-01T08:15:00', read: false },
  { id: 'n3', kind: 'report', message: 'Your weekly sales report is ready', at: '2026-11-01T06:00:00', read: false },
  { id: 'n4', kind: 'mention', message: 'Liam Okafor mentioned you in “Tent supplier terms”', at: '2026-10-31T17:25:00', read: true },
  { id: 'n5', kind: 'billing', message: 'Payment received for invoice INV-2207', at: '2026-10-31T11:05:00', read: true },
  { id: 'n6', kind: 'stock', message: 'Low stock: Summit Headlamp', at: '2026-10-30T15:30:00', read: true },
  { id: 'n7', kind: 'review', message: 'New 5-star review on Granite Trail Boot', at: '2026-10-29T10:10:00', read: true },
]

const TABS: Array<{ id: Tab, label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'mentions', label: 'Mentions' },
]

const ICONS: Record<NotificationKind, string> = {
  order: '📦',
  mention: '💬',
  report: '📈',
  billing: '💳',
  stock: '⚠️',
  review: '⭐',
}

interface NotificationCenterProps {
  initial?: AppNotification[]
}

export function NotificationCenter ({ initial = startingNotifications }: NotificationCenterProps) {
  const [items, setItems] = useState<AppNotification[]>(initial)
  const [tab, setTab] = useState<Tab>('all')

  const counts = useMemo(() => ({
    all: items.length,
    unread: items.filter((item) => !item.read).length,
    mentions: items.filter((item) => item.kind === 'mention').length,
  }), [items])

  const visible = useMemo(() => items.filter((item) => {
    if (tab === 'unread') return !item.read
    if (tab === 'mentions') return item.kind === 'mention'

    return true
  }), [items, tab])

  const markRead = (id: string) => setItems((current) => current.map((item) => (item.id === id ? { ...item, read: true } : item)))
  const markAllRead = () => setItems((current) => current.map((item) => ({ ...item, read: true })))
  const dismiss = (id: string) => setItems((current) => current.filter((item) => item.id !== id))

  return (
    <section className={styles.center} aria-labelledby="notifications-title">
      <header className={styles.header}>
        <h2 id="notifications-title" className={styles.title}>
          Notifications
          {counts.unread > 0 && <span className={styles.badge} data-test="notifications-unread-badge">{counts.unread}</span>}
        </h2>
        <button type="button" className={styles.link} disabled={counts.unread === 0} onClick={markAllRead} data-test="notifications-mark-all">
          Mark all as read
        </button>
      </header>

      <div className={styles.tabs} role="tablist" aria-label="Notification filters">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={clsx(styles.tab, tab === item.id && styles.activeTab)}
            onClick={() => setTab(item.id)}
            data-test="notifications-tab"
            data-id={item.id}
          >
            {item.label} ({counts[item.id]})
          </button>
        ))}
      </div>

      {visible.length === 0
        ? <p className={styles.empty} data-test="notifications-empty">You’re all caught up</p>
        : (
          <ul className={styles.list} role="tabpanel">
            {visible.map((item) => (
              <li key={item.id} className={clsx(styles.item, !item.read && styles.unread)} data-test="notifications-item" data-id={item.id}>
                <span className={styles.icon} aria-hidden="true">{ICONS[item.kind]}</span>
                <span className={styles.body}>
                  <span className={styles.message}>{item.message}</span>
                  <time className={styles.time} dateTime={item.at} data-test="notifications-time">{formatRelative(item.at)}</time>
                </span>
                <span className={styles.actions}>
                  {!item.read && (
                    <button type="button" className={styles.link} onClick={() => markRead(item.id)} data-test="notifications-mark-read">Mark as read</button>
                  )}
                  <button type="button" className={styles.dismiss} aria-label={`Dismiss: ${item.message}`} onClick={() => dismiss(item.id)} data-test="notifications-dismiss">×</button>
                </span>
              </li>
            ))}
          </ul>
        )}
    </section>
  )
}
