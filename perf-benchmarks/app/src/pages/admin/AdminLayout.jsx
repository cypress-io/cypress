import { NavLink, Outlet } from 'react-router-dom'

const LINKS = [
  ['dashboard', '/admin', 'Dashboard'],
  ['orders', '/admin/orders', 'Orders'],
  ['products', '/admin/products', 'Products'],
  ['featured', '/admin/featured', 'Featured'],
]

export function AdminLayout () {
  return (
    <div className="page admin" data-test="admin-page">
      <div className="page-head">
        <p className="eyebrow">Back office</p>
      </div>
      <div className="sidebar-layout">
        <nav className="side-nav" aria-label="Back office" data-test="admin-nav">
          {LINKS.map(([id, to, label]) => <NavLink key={id} to={to} end={to === '/admin'} data-test={`admin-nav-${id}`}>{label}</NavLink>)}
        </nav>
        <div className="sidebar-content"><Outlet /></div>
      </div>
    </div>
  )
}
