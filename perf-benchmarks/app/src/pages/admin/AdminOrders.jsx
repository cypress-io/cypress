import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { ErrorState, Price, Spinner } from '../../components/ui.jsx'
import { api } from '../../lib/api.js'
import { formatDate, formatNumber, plural } from '../../lib/format.js'
import { useLoad, useTitle } from '../../lib/hooks.js'
import { useToasts } from '../../state/toasts.jsx'

export const ORDER_STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled']

const COLUMNS = [
  ['id', 'Order'],
  ['date', 'Date'],
  ['customer', 'Customer'],
  ['items', 'Items'],
  ['total', 'Total'],
  ['status', 'Status'],
]

const sorters = {
  id: (a, b) => a.id - b.id,
  date: (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id,
  customer: (a, b) => a.customerName.localeCompare(b.customerName) || a.id - b.id,
  items: (a, b) => a.itemCount - b.itemCount || a.id - b.id,
  total: (a, b) => a.total - b.total || a.id - b.id,
  status: (a, b) => ORDER_STATUSES.indexOf(a.status) - ORDER_STATUSES.indexOf(b.status) || a.id - b.id,
}

const OrderRow = memo(function OrderRow ({ order, selected, onSelect, onStatus }) {
  return (
    <tr data-test="admin-orders-row" data-id={order.id} data-status={order.status} className={selected ? 'selected' : ''}>
      <td><input type="checkbox" checked={selected} onChange={(e) => onSelect(order.id, e.target.checked)} data-test="admin-orders-select" aria-label={`Select order ${order.id}`} /></td>
      <td data-test="admin-orders-id">#{order.id}</td>
      <td data-test="admin-orders-date">{formatDate(order.createdAt)}</td>
      <td data-test="admin-orders-customer"><span>{order.customerName}</span><br /><span className="muted small">{order.email}</span></td>
      <td data-test="admin-orders-items" className="num">{order.itemCount}</td>
      <td className="num"><Price value={order.total} test="admin-orders-total" /></td>
      <td>
        <label className="visually-hidden" htmlFor={`status-${order.id}`}>Status for order {order.id}</label>
        <select id={`status-${order.id}`} value={order.status} onChange={(e) => onStatus(order, e.target.value)} data-test="admin-orders-row-status" className={`status-select status-${order.status}`}>
          {ORDER_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </td>
    </tr>
  )
})

export function AdminOrders () {
  useTitle('Orders · Back office')

  const result = useLoad('/api/admin/orders')
  const { push } = useToasts()
  const [orders, setOrders] = useState(null)
  const [status, setStatus] = useState('all')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState({ key: 'id', dir: 'desc' })
  const [selected, setSelected] = useState(() => new Set())
  const [bulkPending, setBulkPending] = useState(false)
  const selectAllRef = useRef(null)

  useEffect(() => {
    if (result.status === 'ready') setOrders(result.data.items)
  }, [result.status, result.data])

  const visible = useMemo(() => {
    if (!orders) return []

    const q = search.trim().toLowerCase()
    const list = orders.filter((o) => (status === 'all' || o.status === status) && (!q || String(o.id).includes(q) || o.customerName.toLowerCase().includes(q) || o.email.toLowerCase().includes(q)))
    const cmp = sorters[sort.key]

    return list.sort((a, b) => (sort.dir === 'asc' ? cmp(a, b) : cmp(b, a)))
  }, [orders, status, search, sort])

  const visibleSelected = visible.filter((o) => selected.has(o.id)).length
  const allSelected = visible.length > 0 && visibleSelected === visible.length

  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = visibleSelected > 0 && !allSelected
  }, [visibleSelected, allSelected])

  const onSelect = useMemo(() => (id, checked) => {
    setSelected((prev) => {
      const next = new Set(prev)

      if (checked) next.add(id)
      else next.delete(id)

      return next
    })
  }, [])

  const onStatus = useMemo(() => async (order, next) => {
    const previous = order.status

    setOrders((list) => list.map((o) => (o.id === order.id ? { ...o, status: next } : o)))

    try {
      await api(`/api/admin/orders/${order.id}`, { method: 'PATCH', body: { status: next } })
      push(`Order #${order.id} marked as ${next}`)
    } catch (err) {
      setOrders((list) => list.map((o) => (o.id === order.id ? { ...o, status: previous } : o)))
      push(`Couldn't update order #${order.id}: ${err.message}`, 'error')
    }
  }, [push])

  const toggleAll = (checked) => {
    setSelected((prev) => {
      const next = new Set(prev)

      for (const o of visible) {
        if (checked) next.add(o.id)
        else next.delete(o.id)
      }

      return next
    })
  }

  const bulkShip = async () => {
    const ids = [...selected]

    setBulkPending(true)

    try {
      const { updated } = await api('/api/admin/orders/bulk', { method: 'PATCH', body: { ids, status: 'shipped' } })

      setOrders((list) => list.map((o) => (selected.has(o.id) ? { ...o, status: 'shipped' } : o)))
      setSelected(new Set())
      push(`Marked ${plural(updated, 'order')} as shipped`)
    } catch (err) {
      push(err.message, 'error')
    } finally {
      setBulkPending(false)
    }
  }

  // A new column sorts ascending; clicking the sorted column reverses it.
  const sortBy = (key) => setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }))

  const exportParams = new URLSearchParams()

  if (status !== 'all') exportParams.set('status', status)
  if (search.trim()) exportParams.set('q', search.trim())

  if (result.status === 'error') return <ErrorState test="admin-orders-error" retryTest="admin-orders-retry" onRetry={result.reload} />
  if (!orders) return <Spinner label="Loading orders" test="admin-orders-loading" />

  return (
    <div className="stack" data-test="admin-orders">
      <div className="section-head">
        <h1>Orders</h1>
        <a className="btn btn-ghost btn-small" href={`/api/admin/orders.csv${exportParams.toString() ? `?${exportParams}` : ''}`} download data-test="admin-orders-export">Export CSV</a>
      </div>
      <div className="toolbar">
        <div className="field">
          <label htmlFor="admin-orders-search">Search</label>
          <input id="admin-orders-search" type="search" placeholder="Order number, name or email" value={search} onChange={(e) => setSearch(e.target.value)} data-test="admin-orders-search" />
        </div>
        <div className="field">
          <label htmlFor="admin-orders-status">Status</label>
          <select id="admin-orders-status" value={status} onChange={(e) => setStatus(e.target.value)} data-test="admin-orders-status">
            <option value="all">All statuses</option>
            {ORDER_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div className="bulk">
          <span data-test="admin-orders-selected-count">{selected.size} selected</span>
          <button type="button" className="btn btn-small" data-test="admin-orders-bulk-ship" disabled={selected.size === 0 || bulkPending} onClick={bulkShip}>{bulkPending ? 'Updating…' : 'Mark as shipped'}</button>
        </div>
      </div>
      <p className="muted" data-test="admin-orders-count">Showing {formatNumber(visible.length)} of {formatNumber(orders.length)} orders</p>
      <div className="table-wrap">
        <table className="table table-dense" data-test="admin-orders-table">
          <thead>
            <tr>
              <th scope="col"><input ref={selectAllRef} type="checkbox" checked={allSelected} onChange={(e) => toggleAll(e.target.checked)} data-test="admin-orders-select-all" aria-label="Select all visible orders" disabled={!visible.length} /></th>
              {COLUMNS.map(([key, label]) => (
                <th key={key} scope="col" aria-sort={sort.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={['items', 'total'].includes(key) ? 'num' : ''}>
                  <button type="button" className="sort-btn" data-test="admin-orders-sort" data-id={key} onClick={() => sortBy(key)}>
                    {label}{sort.key === key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((o) => <OrderRow key={o.id} order={o} selected={selected.has(o.id)} onSelect={onSelect} onStatus={onStatus} />)}
          </tbody>
        </table>
        {visible.length === 0 && <p className="state" data-test="admin-orders-empty">No orders match these filters.</p>}
      </div>
    </div>
  )
}
