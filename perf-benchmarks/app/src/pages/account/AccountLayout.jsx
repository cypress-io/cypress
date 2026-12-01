import { NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../../state/auth.jsx'

const LINKS = [
  ['profile', '/account', 'Profile'],
  ['addresses', '/account/addresses', 'Addresses'],
  ['orders', '/account/orders', 'Orders'],
  ['preferences', '/account/preferences', 'Preferences'],
  ['data', '/account/data', 'Your data'],
]

export function AccountLayout () {
  const { user } = useAuth()

  return (
    <div className="page account" data-test="account-page">
      <div className="page-head">
        <h1>Your account</h1>
        <p className="muted">Signed in as <span data-test="account-email">{user.email}</span></p>
      </div>
      <div className="sidebar-layout">
        <nav className="side-nav" aria-label="Account" data-test="account-nav">
          {LINKS.map(([id, to, label]) => <NavLink key={id} to={to} end={to === '/account'} data-test={`account-nav-${id}`}>{label}</NavLink>)}
        </nav>
        <div className="sidebar-content"><Outlet /></div>
      </div>
    </div>
  )
}
