import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { api } from '../lib/api.js'
import { formatDateTime } from '../lib/format.js'
import { useOnClickOutside } from '../lib/hooks.js'
import { useAuth } from '../state/auth.jsx'
import { useCart } from '../state/cart.jsx'
import { useToasts } from '../state/toasts.jsx'

export const NOTIFICATION_POLL_MS = 10000

const NAV = [
  { id: 'products', to: '/products', label: 'Shop' },
  { id: 'journal', to: '/journal', label: 'Journal' },
  { id: 'about', to: '/about', label: 'About' },
  { id: 'faq', to: '/faq', label: 'FAQ' },
  { id: 'contact', to: '/contact', label: 'Contact' },
]

// Polls GET /api/notifications every 10 s while someone is signed in. The
// interval is cleared on sign-out (the effect re-runs with no user).
function useNotifications (user) {
  const [state, setState] = useState({ items: [], unread: 0, status: 'idle' })

  const load = useCallback(async () => {
    try {
      const data = await api('/api/notifications')
      setState({ items: data.items, unread: data.unread, status: 'ready' })
    } catch {
      setState((s) => ({ ...s, status: 'error' }))
    }
  }, [])

  useEffect(() => {
    if (!user) {
      setState({ items: [], unread: 0, status: 'idle' })

      return undefined
    }

    load()
    const id = setInterval(load, NOTIFICATION_POLL_MS)

    return () => clearInterval(id)
  }, [user?.id, load])

  const markRead = async (id) => {
    setState((s) => ({ ...s, items: s.items.map((n) => (n.id === id ? { ...n, read: true } : n)), unread: Math.max(0, s.unread - (s.items.find((n) => n.id === id && !n.read) ? 1 : 0)) }))

    try {
      const { unread } = await api(`/api/notifications/${id}/read`, { method: 'POST' })
      setState((s) => ({ ...s, unread }))
    } catch {
      load()
    }
  }

  const markAllRead = async () => {
    setState((s) => ({ ...s, items: s.items.map((n) => ({ ...n, read: true })), unread: 0 }))

    try {
      await api('/api/notifications/read-all', { method: 'POST' })
    } catch {
      load()
    }
  }

  return { ...state, markRead, markAllRead }
}

function NotificationsMenu ({ user }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const navigate = useNavigate()
  const n = useNotifications(user)

  useOnClickOutside(ref, () => setOpen(false), open)

  const openItem = (item) => {
    if (!item.read) n.markRead(item.id)

    setOpen(false)

    if (item.link) navigate(item.link)
  }

  return (
    <div className="menu" ref={ref} onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
      <button type="button" className="icon-btn" data-test="notifications-bell" aria-haspopup="true" aria-expanded={open} aria-label={`Notifications${n.unread ? ` (${n.unread} unread)` : ''}`} onClick={() => setOpen((o) => !o)}>
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Zm7-6V11a7 7 0 0 0-5.5-6.84V3a1.5 1.5 0 0 0-3 0v1.16A7 7 0 0 0 5 11v5l-2 2v1h18v-1l-2-2Z" /></svg>
        {n.unread > 0 && <span className="badge" data-test="notifications-badge">{n.unread}</span>}
      </button>
      {open && (
        <div className="dropdown dropdown-wide" data-test="notifications-dropdown" role="dialog" aria-label="Notifications">
          <div className="dropdown-header">
            <strong>Notifications</strong>
            <button type="button" className="link-btn" data-test="notifications-mark-all" disabled={n.unread === 0} onClick={n.markAllRead}>Mark all as read</button>
          </div>
          {n.status === 'error' && n.items.length === 0 && <p className="dropdown-empty" data-test="notifications-error">We couldn't load your notifications.</p>}
          {n.status !== 'error' && n.items.length === 0 && <p className="dropdown-empty" data-test="notifications-empty">No notifications yet</p>}
          <ul className="notification-list" data-test="notifications-list">
            {n.items.map((item) => (
              <li key={item.id}>
                <button type="button" className={`notification ${item.read ? '' : 'unread'}`} data-test="notification-item" data-id={item.id} data-read={String(item.read)} onClick={() => openItem(item)}>
                  <span className="notification-title" data-test="notification-title">{item.title}</span>
                  <span className="notification-body" data-test="notification-body">{item.body}</span>
                  <time className="notification-time" dateTime={item.createdAt} data-test="notification-time">{formatDateTime(item.createdAt)}</time>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function UserMenu ({ user, onLogout }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  useOnClickOutside(ref, () => setOpen(false), open)

  const first = user.name.split(' ')[0]
  const initials = user.name.split(' ').map((p) => p[0]).join('').slice(0, 2)

  return (
    <div className="menu" ref={ref} onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
      <button type="button" className="user-btn" data-test="user-menu-toggle" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {user.avatarUrl ? <img src={user.avatarUrl} alt="" className="avatar-sm" data-test="user-menu-avatar" /> : <span className="avatar-sm" aria-hidden="true" data-test="user-menu-avatar">{initials}</span>}
        <span data-test="user-menu-name">{first}</span>
      </button>
      {open && (
        <div className="dropdown" role="menu" data-test="user-menu">
          <p className="dropdown-meta">Signed in as<br /><strong data-test="user-menu-email">{user.email}</strong></p>
          <Link role="menuitem" to="/account" data-test="user-menu-account" onClick={() => setOpen(false)}>Account</Link>
          <Link role="menuitem" to="/account/orders" data-test="user-menu-orders" onClick={() => setOpen(false)}>Orders</Link>
          {user.role === 'admin' && <Link role="menuitem" to="/admin" data-test="user-menu-admin" onClick={() => setOpen(false)}>Back office</Link>}
          <button type="button" role="menuitem" data-test="user-menu-logout" onClick={() => { setOpen(false); onLogout() }}>Sign out</button>
        </div>
      )}
    </div>
  )
}

function SearchForm ({ test, onDone }) {
  const navigate = useNavigate()
  const [value, setValue] = useState('')

  const submit = (e) => {
    e.preventDefault()

    const q = value.trim()

    navigate(q ? `/products?q=${encodeURIComponent(q)}` : '/products')
    setValue('')
    onDone?.()
  }

  return (
    <form role="search" className="search" data-test={test} onSubmit={submit}>
      <label htmlFor={`${test}-input`} className="visually-hidden">Search products</label>
      <input id={`${test}-input`} type="search" placeholder="Search tents, boots, jackets…" value={value} onChange={(e) => setValue(e.target.value)} data-test={`${test}-input`} autoComplete="off" />
      <button type="submit" className="search-btn" data-test={`${test}-submit`} aria-label="Search">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M10 2a8 8 0 1 0 4.9 14.3l5.4 5.4 1.4-1.4-5.4-5.4A8 8 0 0 0 10 2Zm0 2a6 6 0 1 1 0 12 6 6 0 0 1 0-12Z" /></svg>
      </button>
    </form>
  )
}

export function Header ({ onOpenPalette }) {
  const { user, logout } = useAuth()
  const { count } = useCart()
  const { push } = useToasts()
  const navigate = useNavigate()
  const location = useLocation()
  const [drawer, setDrawer] = useState(false)

  useEffect(() => setDrawer(false), [location.pathname, location.search])

  useEffect(() => {
    if (!drawer) return undefined

    const onKey = (e) => e.key === 'Escape' && setDrawer(false)

    document.addEventListener('keydown', onKey)

    return () => document.removeEventListener('keydown', onKey)
  }, [drawer])

  const onLogout = async () => {
    await logout(() => navigate('/'))
    push('You have been signed out', 'info')
  }

  return (
    <header className="site-header" data-test="header">
      <div className="header-inner">
        <button type="button" className="icon-btn nav-toggle" data-test="nav-toggle" aria-label="Open menu" aria-expanded={drawer} aria-controls="nav-drawer" onClick={() => setDrawer(true)}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M3 6h18v2H3zm0 5h18v2H3zm0 5h18v2H3z" /></svg>
        </button>
        <Link to="/" className="logo" data-test="header-logo" aria-label="Fernhill Outfitters home">
          <svg viewBox="0 0 64 64" width="30" height="30" aria-hidden="true"><rect width="64" height="64" rx="14" fill="currentColor" /><path d="M10 48 L26 22 L34 34 L40 26 L54 48 Z" fill="var(--bg)" /></svg>
          <span>Fernhill<span className="logo-sub"> Outfitters</span></span>
        </Link>
        <nav className="main-nav" aria-label="Main" data-test="main-nav">
          {NAV.map((item) => <NavLink key={item.id} to={item.to} data-test={`nav-${item.id}`}>{item.label}</NavLink>)}
        </nav>
        <SearchForm test="header-search" />
        <button type="button" className="palette-btn" data-test="palette-open" onClick={onOpenPalette} aria-label="Open command palette (Ctrl+K)">
          <kbd>Ctrl</kbd><kbd>K</kbd>
        </button>
        <div className="header-actions">
          {user && <NotificationsMenu user={user} />}
          <Link to="/cart" className="icon-btn cart-link" data-test="header-cart" aria-label={`Cart, ${count} item${count === 1 ? '' : 's'}`}>
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M7 18a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm10 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM5.2 4l.4 2H21l-2 8H7.6l.4 2H19v2H6.4L3.6 4H1V2h3.8l.4 2Z" /></svg>
            {count > 0 && <span className="badge" data-test="header-cart-count">{count}</span>}
          </Link>
          {user
            ? <UserMenu user={user} onLogout={onLogout} />
            : <Link to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} className="btn btn-small btn-ghost" data-test="header-login">Sign in</Link>}
        </div>
      </div>
      {drawer && (
        <div className="drawer-backdrop" data-test="nav-drawer-backdrop" onClick={() => setDrawer(false)}>
          <aside id="nav-drawer" className="drawer" data-test="nav-drawer" role="dialog" aria-modal="true" aria-label="Menu" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-header">
              <strong>Menu</strong>
              <button type="button" className="icon-btn" data-test="nav-drawer-close" aria-label="Close menu" onClick={() => setDrawer(false)}>×</button>
            </div>
            <SearchForm test="nav-drawer-search" onDone={() => setDrawer(false)} />
            <nav aria-label="Mobile">
              {NAV.map((item) => <NavLink key={item.id} to={item.to} data-test="nav-drawer-link" data-id={item.id}>{item.label}</NavLink>)}
              <NavLink to="/cart" data-test="nav-drawer-link" data-id="cart">Cart{count > 0 ? ` (${count})` : ''}</NavLink>
              {user
                ? <NavLink to="/account" data-test="nav-drawer-link" data-id="account">Account</NavLink>
                : <NavLink to="/login" data-test="nav-drawer-link" data-id="login">Sign in</NavLink>}
            </nav>
          </aside>
        </div>
      )}
    </header>
  )
}
