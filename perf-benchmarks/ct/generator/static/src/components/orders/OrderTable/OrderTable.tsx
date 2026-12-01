import { useCallback, useMemo, useState } from 'react'
import clsx from 'clsx'
import { useSortedRows } from '../../../hooks/useSortedRows'
import { usePagination } from '../../../hooks/usePagination'
import { formatCurrency, formatDay, toDate } from '../../../utils/format'
import * as styles from './OrderTable.module.css'

export type OrderStatus = 'pending' | 'processing' | 'shipped' | 'delivered' | 'cancelled'

export interface Order {
  number: string
  customer: string
  placed: string
  status: OrderStatus
  total: number
}

type SortKey = 'number' | 'customer' | 'placed' | 'total'

export const tableOrders: Order[] = [
  { number: 'FH-1041', customer: 'Ava Thompson', placed: '2026-10-02', status: 'delivered', total: 184.5 },
  { number: 'FH-1042', customer: 'Liam Okafor', placed: '2026-10-05', status: 'shipped', total: 92 },
  { number: 'FH-1043', customer: 'Sofia Marquez', placed: '2026-10-07', status: 'processing', total: 312.75 },
  { number: 'FH-1044', customer: 'Noah Bergstrom', placed: '2026-10-09', status: 'cancelled', total: 45.99 },
  { number: 'FH-1045', customer: 'Priya Raman', placed: '2026-10-12', status: 'shipped', total: 1204.1 },
  { number: 'FH-1046', customer: 'Mateo Rossi', placed: '2026-10-14', status: 'pending', total: 67.3 },
  { number: 'FH-1047', customer: 'Hannah Schultz', placed: '2026-10-15', status: 'delivered', total: 239 },
  { number: 'FH-1048', customer: 'Kenji Watanabe', placed: '2026-10-18', status: 'shipped', total: 18.25 },
  { number: 'FH-1049', customer: 'Grace Adeyemi', placed: '2026-10-21', status: 'processing', total: 455.6 },
  { number: 'FH-1050', customer: 'Lucas Moreau', placed: '2026-10-24', status: 'delivered', total: 129.99 },
  { number: 'FH-1051', customer: 'Isla Fitzgerald', placed: '2026-10-27', status: 'pending', total: 74.4 },
  { number: 'FH-1052', customer: 'Omar Haddad', placed: '2026-10-30', status: 'shipped', total: 560 },
]

const STATUSES: OrderStatus[] = ['pending', 'processing', 'shipped', 'delivered', 'cancelled']

const COLUMNS: Array<{ key: SortKey, label: string }> = [
  { key: 'number', label: 'Order' },
  { key: 'customer', label: 'Customer' },
  { key: 'placed', label: 'Placed' },
  { key: 'total', label: 'Total' },
]

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)

interface OrderTableProps {
  orders?: Order[]
  pageSize?: number
}

export function OrderTable ({ orders = tableOrders, pageSize = 5 }: OrderTableProps) {
  const [status, setStatus] = useState<OrderStatus | 'all'>('all')

  const filtered = useMemo(() => (status === 'all' ? orders : orders.filter((order) => order.status === status)), [orders, status])

  const getValue = useCallback((order: Order, key: SortKey) => (key === 'placed' ? toDate(order.placed) : order[key]), [])
  const { sorted, toggleSort, ariaSort } = useSortedRows<Order, SortKey>(filtered, getValue, { key: 'number', direction: 'ascending' })
  const pagination = usePagination(sorted, pageSize)

  const onSort = (key: SortKey) => {
    toggleSort(key)
    pagination.reset()
  }

  const onStatus = (value: OrderStatus | 'all') => {
    setStatus(value)
    pagination.reset()
  }

  return (
    <section className={styles.panel} aria-labelledby="order-table-title">
      <header className={styles.toolbar}>
        <h2 id="order-table-title" className={styles.title}>Recent orders</h2>
        <select aria-label="Filter by status" value={status} onChange={(event) => onStatus(event.target.value as OrderStatus | 'all')} data-test="orders-status">
          <option value="all">All statuses</option>
          {STATUSES.map((value) => <option key={value} value={value}>{capitalize(value)}</option>)}
        </select>
      </header>

      <table className={styles.table}>
        <thead>
          <tr>
            {COLUMNS.map((column) => (
              <th key={column.key} scope="col" aria-sort={ariaSort(column.key)} data-test={`orders-header-${column.key}`}>
                <button type="button" className={styles.sort} onClick={() => onSort(column.key)} data-test={`orders-sort-${column.key}`}>
                  {column.label}
                </button>
              </th>
            ))}
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {pagination.pageItems.map((order) => (
            <tr key={order.number} data-test="orders-row" data-id={order.number}>
              <td>{order.number}</td>
              <td>{order.customer}</td>
              <td data-test="orders-cell-placed">{formatDay(order.placed)}</td>
              <td className={styles.money} data-test="orders-cell-total">{formatCurrency(order.total)}</td>
              <td>
                <span className={clsx(styles.status, styles[order.status])} data-test="orders-cell-status">{capitalize(order.status)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <footer className={styles.pager}>
        <button type="button" onClick={pagination.previous} disabled={!pagination.hasPrevious} data-test="orders-prev">Previous</button>
        <span data-test="orders-page">Page {pagination.page} of {pagination.pageCount}</span>
        <span className={styles.range}>Showing {pagination.firstIndex}–{pagination.lastIndex} of {filtered.length}</span>
        <button type="button" onClick={pagination.next} disabled={!pagination.hasNext} data-test="orders-next">Next</button>
      </footer>
    </section>
  )
}
