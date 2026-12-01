import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api.js'
import { readJson, writeJson } from '../lib/hooks.js'
import { useAuth } from '../state/auth.jsx'
import { usePrefs } from '../state/prefs.jsx'

export const RECENT_KEY = 'fh_palette_recent'
const MAX_RECENT = 5

const PAGES = [
  { path: '/', label: 'Home' },
  { path: '/products', label: 'All products' },
  { path: '/cart', label: 'Cart' },
  { path: '/checkout', label: 'Checkout' },
  { path: '/account', label: 'Account profile' },
  { path: '/account/orders', label: 'Order history' },
  { path: '/account/addresses', label: 'Saved addresses' },
  { path: '/account/preferences', label: 'Preferences' },
  { path: '/account/data', label: 'Your data' },
  { path: '/journal', label: 'Journal' },
  { path: '/about', label: 'About Fernhill' },
  { path: '/faq', label: 'FAQ' },
  { path: '/contact', label: 'Contact us' },
  { path: '/admin', label: 'Admin dashboard', admin: true },
  { path: '/admin/orders', label: 'Admin orders', admin: true },
  { path: '/admin/products', label: 'Admin products', admin: true },
  { path: '/admin/featured', label: 'Featured products', admin: true },
]

const readRecent = () => {
  const list = readJson(window.localStorage, RECENT_KEY, [])

  return Array.isArray(list) ? list.filter((q) => typeof q === 'string').slice(0, MAX_RECENT) : []
}

export function CommandPalette ({ open, onClose }) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { formatPrice } = usePrefs()
  const [query, setQuery] = useState('')
  const [products, setProducts] = useState({ q: '', items: [], status: 'idle' })
  const [active, setActive] = useState(0)
  const [recent, setRecent] = useState(readRecent)
  const inputRef = useRef(null)

  useEffect(() => {
    if (open) {
      setQuery('')
      setActive(0)
      setRecent(readRecent())
      setProducts({ q: '', items: [], status: 'idle' })
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [open])

  const q = query.trim()

  useEffect(() => {
    if (!open || !q) return undefined

    // Every keystroke sends a request; responses for an older query are ignored
    // rather than aborted, so each request completes.
    let stale = false

    setProducts((p) => ({ ...p, status: 'loading' }))
    api(`/api/products?q=${encodeURIComponent(q)}&pageSize=5`)
      .then((data) => !stale && setProducts({ q, items: data.items, status: 'ready' }))
      .catch(() => !stale && setProducts({ q, items: [], status: 'error' }))

    return () => { stale = true }
  }, [open, q])

  const items = useMemo(() => {
    const pages = PAGES.filter((p) => !p.admin || user?.role === 'admin')

    if (!q) {
      return [
        ...recent.map((r) => ({ id: `recent:${r}`, kind: 'recent', label: r, query: r })),
        ...pages.map((p) => ({ id: `page:${p.path}`, kind: 'page', label: p.label, path: p.path })),
      ]
    }

    const needle = q.toLowerCase()
    const pageHits = pages.filter((p) => p.label.toLowerCase().includes(needle)).map((p) => ({ id: `page:${p.path}`, kind: 'page', label: p.label, path: p.path }))
    const productHits = products.q === q ? products.items.map((p) => ({ id: `product:${p.id}`, kind: 'product', label: p.name, path: `/products/${p.id}`, meta: formatPrice(p.price) })) : []

    return [...pageHits, ...productHits]
  }, [q, recent, products, user, formatPrice])

  useEffect(() => {
    setActive((i) => (items.length ? Math.min(i, items.length - 1) : 0))
  }, [items.length])

  if (!open) return null

  const remember = (text) => {
    if (!text) return

    const next = [text, ...readRecent().filter((r) => r.toLowerCase() !== text.toLowerCase())].slice(0, MAX_RECENT)

    writeJson(window.localStorage, RECENT_KEY, next)
  }

  const choose = (item) => {
    if (!item) return

    if (item.kind === 'recent') {
      setQuery(item.query)
      setActive(0)

      return
    }

    remember(q)
    onClose()
    navigate(item.path)
  }

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => (items.length ? (i + 1) % items.length : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => (items.length ? (i - 1 + items.length) % items.length : 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      choose(items[active])
    } else if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    }
  }

  const groups = [
    ['recent', 'Recent searches'],
    ['page', 'Pages'],
    ['product', 'Products'],
  ]

  return (
    <div className="palette-backdrop" data-test="palette-backdrop" onMouseDown={onClose}>
      <div className="palette" data-test="palette" role="dialog" aria-modal="true" aria-label="Command palette" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={inputRef}
          className="palette-input"
          data-test="palette-input"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-results"
          aria-activedescendant={items[active] ? `palette-opt-${active}` : undefined}
          aria-label="Search pages and products"
          placeholder="Search pages and products…"
          value={query}
          onChange={(e) => { setQuery(e.target.value); setActive(0) }}
          onKeyDown={onKeyDown}
          autoComplete="off"
        />
        <ul id="palette-results" className="palette-results" role="listbox" data-test="palette-results">
          {groups.map(([kind, title]) => {
            const group = items.map((item, index) => ({ item, index })).filter(({ item }) => item.kind === kind)

            if (!group.length) return null

            return (
              <li key={kind} role="presentation">
                <p className="palette-group" data-test={`palette-group-${kind}`}>{title}</p>
                <ul role="presentation">
                  {group.map(({ item, index }) => (
                    <li
                      key={item.id}
                      id={`palette-opt-${index}`}
                      role="option"
                      aria-selected={index === active}
                      className="palette-item"
                      data-test="palette-item"
                      data-id={item.id}
                      data-kind={item.kind}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => choose(item)}
                    >
                      <span>{item.label}</span>
                      {item.meta && <span className="palette-meta">{item.meta}</span>}
                    </li>
                  ))}
                </ul>
              </li>
            )
          })}
        </ul>
        {q && products.status === 'loading' && <p className="palette-status" data-test="palette-loading">Searching products…</p>}
        {q && products.status === 'ready' && products.q === q && items.length === 0 && <p className="palette-status" data-test="palette-empty">No results for “{q}”</p>}
        {q && products.status === 'error' && <p className="palette-status" data-test="palette-error">Product search is unavailable right now.</p>}
        <p className="palette-hint"><kbd>↑</kbd><kbd>↓</kbd> to move · <kbd>Enter</kbd> to open · <kbd>Esc</kbd> to close</p>
      </div>
    </div>
  )
}
