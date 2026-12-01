import { useMemo, useState } from 'react'
import clsx from 'clsx'
import { formatDay, pluralize } from '../../../utils/format'
import * as styles from './CustomerDirectory.module.css'

export type CustomerPlan = 'Free' | 'Pro' | 'Enterprise'

export interface Customer {
  id: string
  name: string
  email: string
  plan: CustomerPlan
  status: 'active' | 'trial' | 'paused'
  joined: string
  seats: number
}

export const directoryCustomers: Customer[] = [
  { id: 'c-1001', name: 'Ava Thompson', email: 'ava.thompson@example.com', plan: 'Pro', status: 'active', joined: '2024-03-14', seats: 12 },
  { id: 'c-1002', name: 'Liam Okafor', email: 'liam.okafor@example.com', plan: 'Enterprise', status: 'active', joined: '2023-11-02', seats: 140 },
  { id: 'c-1003', name: 'Sofia Marquez', email: 'sofia.marquez@example.com', plan: 'Free', status: 'trial', joined: '2026-10-21', seats: 1 },
  { id: 'c-1004', name: 'Noah Bergstrom', email: 'noah.bergstrom@example.com', plan: 'Pro', status: 'paused', joined: '2025-01-09', seats: 8 },
  { id: 'c-1005', name: 'Priya Raman', email: 'priya.raman@example.com', plan: 'Enterprise', status: 'active', joined: '2022-06-30', seats: 320 },
  { id: 'c-1006', name: 'Mateo Rossi', email: 'mateo.rossi@example.com', plan: 'Free', status: 'active', joined: '2026-08-12', seats: 2 },
  { id: 'c-1007', name: 'Hannah Schultz', email: 'hannah.schultz@example.com', plan: 'Pro', status: 'active', joined: '2025-05-27', seats: 25 },
  { id: 'c-1008', name: 'Kenji Watanabe', email: 'kenji.watanabe@example.com', plan: 'Enterprise', status: 'paused', joined: '2024-09-18', seats: 75 },
]

const PLANS: CustomerPlan[] = ['Free', 'Pro', 'Enterprise']

interface CustomerDirectoryProps {
  customers?: Customer[]
}

export function CustomerDirectory ({ customers = directoryCustomers }: CustomerDirectoryProps) {
  const [query, setQuery] = useState('')
  const [plan, setPlan] = useState<CustomerPlan | 'all'>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()

    return customers.filter((customer) => {
      if (plan !== 'all' && customer.plan !== plan) return false
      if (!needle) return true

      return customer.name.toLowerCase().includes(needle) || customer.email.toLowerCase().includes(needle)
    })
  }, [customers, query, plan])

  const selected = customers.find((customer) => customer.id === selectedId) ?? null

  return (
    <section className={styles.directory} aria-labelledby="customer-directory-title">
      <header className={styles.toolbar}>
        <h2 id="customer-directory-title" className={styles.title}>Customer directory</h2>
        <input
          className={styles.search}
          type="search"
          placeholder="Search by name or email"
          aria-label="Search customers"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          data-test="customers-search"
        />
        <select
          className={styles.select}
          aria-label="Filter by plan"
          value={plan}
          onChange={(event) => setPlan(event.target.value as CustomerPlan | 'all')}
          data-test="customers-plan"
        >
          <option value="all">All plans</option>
          {PLANS.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <span className={styles.count} data-test="customers-count">{pluralize(visible.length, 'customer')}</span>
      </header>

      {visible.length === 0
        ? <p className={styles.empty} data-test="customers-empty">No customers match “{query.trim()}”.</p>
        : (
          <ul className={styles.list}>
            {visible.map((customer) => (
              <li key={customer.id}>
                <button
                  type="button"
                  className={clsx(styles.row, customer.id === selectedId && styles.selected)}
                  onClick={() => setSelectedId(customer.id)}
                  aria-pressed={customer.id === selectedId}
                  data-test="customers-row"
                  data-id={customer.id}
                >
                  <span className={styles.name}>{customer.name}</span>
                  <span className={styles.email}>{customer.email}</span>
                  <span className={clsx(styles.plan, styles[`plan${customer.plan}`])} data-test="customers-row-plan">{customer.plan}</span>
                </button>
              </li>
            ))}
          </ul>
        )}

      {selected && (
        <aside className={styles.detail} aria-label="Customer details" data-test="customers-detail">
          <h3 className={styles.detailName} data-test="customers-detail-name">{selected.name}</h3>
          <dl className={styles.facts}>
            <dt>Email</dt>
            <dd>{selected.email}</dd>
            <dt>Plan</dt>
            <dd>{selected.plan} · {pluralize(selected.seats, 'seat')}</dd>
            <dt>Status</dt>
            <dd className={clsx(styles.status, styles[selected.status])}>{selected.status}</dd>
          </dl>
          <p className={styles.since}>Customer since {formatDay(selected.joined, 'MMMM d, yyyy')}</p>
          <button type="button" className={styles.close} onClick={() => setSelectedId(null)} data-test="customers-detail-close">
            Close
          </button>
        </aside>
      )}
    </section>
  )
}
