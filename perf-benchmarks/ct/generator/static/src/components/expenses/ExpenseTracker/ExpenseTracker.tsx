import { useMemo, useState, type FormEvent } from 'react'
import clsx from 'clsx'
import { compareAsc, parseISO } from 'date-fns'
import { formatCurrency, formatDay } from '../../../utils/format'
import * as styles from './ExpenseTracker.module.css'

export type ExpenseCategory = 'Marketing' | 'Meals' | 'Software' | 'Travel' | 'Office'

export interface Expense {
  id: string
  description: string
  category: ExpenseCategory
  amount: number
  date: string
}

const CATEGORIES: ExpenseCategory[] = ['Marketing', 'Meals', 'Software', 'Travel', 'Office']

export const startingExpenses: Expense[] = [
  { id: 'e1', description: 'Trade show booth deposit', category: 'Marketing', amount: 650, date: '2026-11-03' },
  { id: 'e2', description: 'Team offsite lunch', category: 'Meals', amount: 182.4, date: '2026-11-05' },
  { id: 'e3', description: 'Figma seats', category: 'Software', amount: 225, date: '2026-11-06' },
  { id: 'e4', description: 'Flights to Denver', category: 'Travel', amount: 312.18, date: '2026-11-09' },
]

const roundCents = (value: number) => Math.round(value * 100) / 100

interface ExpenseTrackerProps {
  budget?: number
  defaultDate?: string
}

export function ExpenseTracker ({ budget = 1500, defaultDate = '2026-11-15' }: ExpenseTrackerProps) {
  const [expenses, setExpenses] = useState<Expense[]>(startingExpenses)
  const [description, setDescription] = useState('')
  const [amount, setAmount] = useState('')
  const [category, setCategory] = useState<ExpenseCategory>('Marketing')
  const [date, setDate] = useState(defaultDate)
  const [filter, setFilter] = useState<ExpenseCategory | 'all'>('all')
  const [error, setError] = useState<string | null>(null)
  const [nextId, setNextId] = useState(5)

  const sorted = useMemo(() => [...expenses].sort((a, b) => compareAsc(parseISO(a.date), parseISO(b.date))), [expenses])
  const visible = filter === 'all' ? sorted : sorted.filter((expense) => expense.category === filter)
  const total = roundCents(expenses.reduce((sum, expense) => sum + expense.amount, 0))
  const filteredTotal = roundCents(visible.reduce((sum, expense) => sum + expense.amount, 0))
  const used = Math.min(100, Math.round((total / budget) * 100))

  const add = (event: FormEvent) => {
    event.preventDefault()

    const value = Number.parseFloat(amount)

    if (!description.trim()) return setError('Add a description')
    if (!(value > 0)) return setError('Enter an amount greater than zero')

    setExpenses((current) => [...current, { id: `e${nextId}`, description: description.trim(), category, amount: roundCents(value), date }])
    setNextId((id) => id + 1)
    setDescription('')
    setAmount('')
    setError(null)
  }

  return (
    <section className={styles.tracker} aria-labelledby="expenses-title">
      <header className={styles.header}>
        <h2 id="expenses-title" className={styles.title}>November expenses</h2>
        <strong data-test="expenses-total">{formatCurrency(total)}</strong>
      </header>

      <div className={styles.budget}>
        <div className={styles.meter} role="meter" aria-label="Budget used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={used}>
          <span className={clsx(styles.fill, total > budget && styles.over)} style={{ width: `${used}%` }} />
        </div>
        {total > budget
          ? <p className={styles.overText} role="alert" data-test="expenses-over">Over budget by {formatCurrency(roundCents(total - budget))}</p>
          : <p className={styles.remaining} data-test="expenses-remaining">{formatCurrency(roundCents(budget - total))} left of {formatCurrency(budget)}</p>}
      </div>

      <form className={styles.form} onSubmit={add} noValidate>
        <input className={styles.input} placeholder="Description" aria-label="Description" value={description} onChange={(event) => setDescription(event.target.value)} data-test="expenses-description" />
        <input className={styles.amount} type="number" step="0.01" placeholder="0.00" aria-label="Amount" value={amount} onChange={(event) => setAmount(event.target.value)} data-test="expenses-amount" />
        <select aria-label="Category" value={category} onChange={(event) => setCategory(event.target.value as ExpenseCategory)} data-test="expenses-category">
          {CATEGORIES.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <input type="date" aria-label="Date" value={date} onChange={(event) => setDate(event.target.value)} data-test="expenses-date" />
        <button type="submit" className={styles.button} data-test="expenses-add">Add expense</button>
        {error && <p className={styles.error} role="alert" data-test="expenses-error">{error}</p>}
      </form>

      <div className={styles.filter}>
        <select aria-label="Show category" value={filter} onChange={(event) => setFilter(event.target.value as ExpenseCategory | 'all')} data-test="expenses-filter">
          <option value="all">All categories</option>
          {CATEGORIES.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <span data-test="expenses-filter-total">{formatCurrency(filteredTotal)}</span>
      </div>

      <ul className={styles.list}>
        {visible.map((expense) => (
          <li key={expense.id} className={styles.row} data-test="expenses-row" data-id={expense.id}>
            <span className={styles.date}>{formatDay(expense.date, 'EEE, MMM d')}</span>
            <span className={styles.description}>{expense.description}</span>
            <span className={styles.category}>{expense.category}</span>
            <span className={styles.money}>{formatCurrency(expense.amount)}</span>
            <button type="button" className={styles.delete} aria-label={`Delete ${expense.description}`} onClick={() => setExpenses((current) => current.filter((item) => item.id !== expense.id))} data-test="expenses-delete">
              Delete
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
