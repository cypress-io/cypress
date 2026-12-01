import { StrictMode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { App } from './App.jsx'
import { AuthProvider } from './state/auth.jsx'
import { CartProvider } from './state/cart.jsx'
import { PrefsProvider } from './state/prefs.jsx'
import { ToastProvider } from './state/toasts.jsx'
import './styles.css'

const root = createRoot(document.getElementById('root'))

// Render the first frame synchronously so the shell and its global listeners
// (Ctrl+K, storage sync) exist before the window load event fires.
flushSync(() => root.render(
  <StrictMode>
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <PrefsProvider>
        <ToastProvider>
          <AuthProvider>
            <CartProvider>
              <App />
            </CartProvider>
          </AuthProvider>
        </ToastProvider>
      </PrefsProvider>
    </BrowserRouter>
  </StrictMode>,
))
