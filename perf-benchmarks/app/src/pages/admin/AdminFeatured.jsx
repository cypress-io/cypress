import { useEffect, useRef, useState } from 'react'
import { ErrorState, Spinner } from '../../components/ui.jsx'
import { api } from '../../lib/api.js'
import { useLoad, useTitle } from '../../lib/hooks.js'
import { useToasts } from '../../state/toasts.jsx'

// Moves `id` into the position currently held by `targetId`; the items in
// between shift by one. Dropping the first item on the third gives B, C, A, D…
export function moveTo (order, id, targetId) {
  const from = order.indexOf(id)
  const to = order.indexOf(targetId)

  if (from < 0 || to < 0 || from === to) return order

  const next = order.slice()

  next.splice(from, 1)
  next.splice(to, 0, id)

  return next
}

export function AdminFeatured () {
  useTitle('Featured products · Back office')

  const result = useLoad('/api/admin/featured')
  const { push } = useToasts()
  const [items, setItems] = useState(null)
  const [saved, setSaved] = useState([])
  const [order, setOrder] = useState([])
  const [dragId, setDragId] = useState(null)
  const [overId, setOverId] = useState(null)
  const [announce, setAnnounce] = useState('')
  const [saving, setSaving] = useState(false)
  const dragRef = useRef(null)
  const listRef = useRef(null)

  useEffect(() => {
    if (result.status === 'ready') {
      setItems(new Map(result.data.items.map((p) => [p.id, p])))
      setSaved(result.data.ids)
      setOrder(result.data.ids)
    }
  }, [result.status, result.data])

  if (result.status === 'error') return <ErrorState test="admin-featured-error" retryTest="admin-featured-retry" onRetry={result.reload} />
  if (!items) return <Spinner label="Loading featured products" test="admin-featured-loading" />

  const dirty = order.join(',') !== saved.join(',')
  const nameOf = (id) => items.get(id)?.name ?? `Product ${id}`

  const reorder = (id, targetId) => {
    const next = moveTo(order, id, targetId)

    if (next !== order) {
      setOrder(next)
      setAnnounce(`${nameOf(id)} moved to position ${next.indexOf(id) + 1} of ${next.length}`)
    }
  }

  const onKeyDown = (e, id) => {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return

    e.preventDefault()

    const i = order.indexOf(id)
    const j = e.key === 'ArrowUp' ? i - 1 : i + 1

    if (j < 0 || j >= order.length) return

    reorder(id, order[j])
    requestAnimationFrame(() => listRef.current?.querySelector(`[data-id="${id}"]`)?.focus())
  }

  const save = async () => {
    setSaving(true)

    try {
      const data = await api('/api/admin/featured', { method: 'PUT', body: { ids: order } })

      setSaved(data.ids)
      push('Featured order saved')
    } catch (err) {
      push(err.message, 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="stack" data-test="admin-featured">
      <h1>Featured products</h1>
      <p className="muted">Drag products to change the order they appear on the home page, or focus one and press <kbd>Alt</kbd>+<kbd>↑</kbd>/<kbd>↓</kbd>.</p>
      <ol className="featured-list" data-test="admin-featured-list" ref={listRef}>
        {order.map((id, index) => (
          <li
            key={id}
            className={`featured-item ${dragId === id ? 'dragging' : ''} ${overId === id && dragId !== id ? 'drag-over' : ''}`}
            data-test="admin-featured-item"
            data-id={id}
            data-dragging={String(dragId === id)}
            draggable="true"
            tabIndex={0}
            aria-label={`${index + 1}. ${nameOf(id)}`}
            onKeyDown={(e) => onKeyDown(e, id)}
            onDragStart={(e) => {
              dragRef.current = id
              setDragId(id)

              if (e.dataTransfer) {
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('text/plain', String(id))
              }
            }}
            onDragEnter={(e) => { e.preventDefault(); setOverId(id) }}
            onDragOver={(e) => {
              e.preventDefault()

              if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
            }}
            onDrop={(e) => {
              e.preventDefault()

              const raw = e.dataTransfer?.getData('text/plain')
              const from = raw ? Number(raw) : dragRef.current

              if (from) reorder(from, id)

              dragRef.current = null
              setDragId(null)
              setOverId(null)
            }}
            onDragEnd={() => {
              dragRef.current = null
              setDragId(null)
              setOverId(null)
            }}
          >
            <span className="drag-handle" aria-hidden="true">⋮⋮</span>
            <span className="featured-position" data-test="admin-featured-position">{index + 1}</span>
            <img src={items.get(id)?.image} alt="" width="48" height="48" />
            <span className="featured-name" data-test="admin-featured-name">{nameOf(id)}</span>
            <span className="muted small">#{id}</span>
          </li>
        ))}
      </ol>
      <p className="visually-hidden" aria-live="assertive" data-test="admin-featured-announce">{announce}</p>
      <div className="form-actions">
        {dirty && <span className="muted" data-test="admin-featured-status">Unsaved changes</span>}
        <button type="button" className="btn btn-ghost" data-test="admin-featured-reset" disabled={!dirty || saving} onClick={() => setOrder(saved)}>Reset</button>
        <button type="button" className="btn" data-test="admin-featured-save" disabled={!dirty || saving} onClick={save}>{saving ? 'Saving…' : 'Save order'}</button>
      </div>
    </div>
  )
}
