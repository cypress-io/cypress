import { useEffect, useState } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { CommandPalette } from './components/CommandPalette.jsx'
import { Footer } from './components/Footer.jsx'
import { Header } from './components/Header.jsx'
import { RequireAdmin, RequireAuth } from './components/ui.jsx'
import { ToastViewport } from './state/toasts.jsx'
import { Home } from './pages/Home.jsx'
import { Login } from './pages/Login.jsx'
import { SsoCallback } from './pages/SsoCallback.jsx'
import { ForgotPassword, ResetPassword } from './pages/PasswordReset.jsx'
import { Catalog } from './pages/Catalog.jsx'
import { ProductDetail } from './pages/ProductDetail.jsx'
import { Cart } from './pages/Cart.jsx'
import { Checkout } from './pages/checkout/Checkout.jsx'
import { OrderConfirmation } from './pages/OrderConfirmation.jsx'
import { AccountLayout } from './pages/account/AccountLayout.jsx'
import { Profile } from './pages/account/Profile.jsx'
import { Addresses } from './pages/account/Addresses.jsx'
import { OrderHistory, OrderDetail } from './pages/account/Orders.jsx'
import { Preferences } from './pages/account/Preferences.jsx'
import { DataExport } from './pages/account/DataExport.jsx'
import { AdminLayout } from './pages/admin/AdminLayout.jsx'
import { Dashboard } from './pages/admin/Dashboard.jsx'
import { AdminOrders } from './pages/admin/AdminOrders.jsx'
import { AdminProducts } from './pages/admin/AdminProducts.jsx'
import { AdminFeatured } from './pages/admin/AdminFeatured.jsx'
import { Journal, JournalPost } from './pages/Journal.jsx'
import { About, Contact, Faq, NotFound } from './pages/Static.jsx'

function ScrollToTop () {
  const { pathname } = useLocation()

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])

  return null
}

export function App () {
  const [palette, setPalette] = useState(false)

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPalette(true)
      }
    }

    window.addEventListener('keydown', onKey)

    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="app">
      <a href="#main" className="skip-link">Skip to content</a>
      <ScrollToTop />
      <Header onOpenPalette={() => setPalette(true)} />
      <main id="main" className="main">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/login" element={<Login />} />
          <Route path="/sso/callback" element={<SsoCallback />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/products" element={<Catalog />} />
          <Route path="/products/:id" element={<ProductDetail />} />
          <Route path="/cart" element={<Cart />} />
          <Route path="/checkout/*" element={<RequireAuth><Checkout /></RequireAuth>} />
          <Route path="/orders/:id/confirmation" element={<RequireAuth><OrderConfirmation /></RequireAuth>} />
          <Route path="/account" element={<RequireAuth><AccountLayout /></RequireAuth>}>
            <Route index element={<Profile />} />
            <Route path="addresses" element={<Addresses />} />
            <Route path="orders" element={<OrderHistory />} />
            <Route path="orders/:id" element={<OrderDetail />} />
            <Route path="preferences" element={<Preferences />} />
            <Route path="data" element={<DataExport />} />
          </Route>
          <Route path="/admin" element={<RequireAdmin><AdminLayout /></RequireAdmin>}>
            <Route index element={<Dashboard />} />
            <Route path="orders" element={<AdminOrders />} />
            <Route path="products" element={<AdminProducts />} />
            <Route path="featured" element={<AdminFeatured />} />
          </Route>
          <Route path="/journal" element={<Journal />} />
          <Route path="/journal/:id" element={<JournalPost />} />
          <Route path="/about" element={<About />} />
          <Route path="/faq" element={<Faq />} />
          <Route path="/contact" element={<Contact />} />
          <Route path="/home" element={<Navigate to="/" replace />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
      <Footer />
      <CommandPalette open={palette} onClose={() => setPalette(false)} />
      <ToastViewport />
    </div>
  )
}
