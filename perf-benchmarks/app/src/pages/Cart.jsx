import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ErrorState, Price, Spinner } from '../components/ui.jsx'
import { api } from '../lib/api.js'
import { optionsLabel, plural } from '../lib/format.js'
import { useTitle } from '../lib/hooks.js'
import { useQuote } from '../lib/useQuote.js'
import { MAX_LINE_QTY, useCart } from '../state/cart.jsx'
import { usePrefs } from '../state/prefs.jsx'
import { useToasts } from '../state/toasts.jsx'

export const SHIPPING_OPTIONS = [
  ['standard', 'Standard (5–7 business days)'],
  ['express', 'Express (2–3 business days)'],
  ['overnight', 'Overnight (next business day)'],
]

function PromoForm () {
  const cart = useCart()
  const [code, setCode] = useState('')
  const [error, setError] = useState(null)
  const [pending, setPending] = useState(false)
  const [applied, setApplied] = useState(null)

  const apply = async (e) => {
    e.preventDefault()

    if (!code.trim()) {
      setError('Enter a promo code')

      return
    }

    setPending(true)
    setError(null)

    try {
      const promo = await api('/api/cart/promo', { method: 'POST', body: { code: code.trim() } })

      cart.setPromo(promo.code)
      setApplied(promo)
      setCode('')
    } catch (err) {
      setError(err.message)
    } finally {
      setPending(false)
    }
  }

  if (cart.promoCode) {
    return (
      <div className="promo-applied" data-test="cart-promo-applied">
        <span><strong data-test="cart-promo-code">{cart.promoCode}</strong>{applied?.code === cart.promoCode ? ` · ${applied.description}` : ''}</span>
        <button type="button" className="link-btn" data-test="cart-promo-remove" onClick={() => { cart.setPromo(null); setApplied(null) }}>Remove</button>
      </div>
    )
  }

  return (
    <form className="promo" onSubmit={apply} noValidate data-test="cart-promo-form">
      <label htmlFor="cart-promo-input">Promo code</label>
      <div className="inline-form">
        <input id="cart-promo-input" value={code} onChange={(e) => setCode(e.target.value)} data-test="cart-promo-input" autoComplete="off" aria-invalid={error ? 'true' : undefined} aria-describedby={error ? 'cart-promo-error' : undefined} />
        <button type="submit" className="btn btn-ghost" data-test="cart-promo-apply" disabled={pending}>{pending ? 'Applying…' : 'Apply'}</button>
      </div>
      {error && <p className="field-error" id="cart-promo-error" role="alert" data-test="cart-promo-error">{error}</p>}
    </form>
  )
}

export function Cart () {
  useTitle('Your cart')

  const cart = useCart()
  const navigate = useNavigate()
  const { push } = useToasts()
  const { formatPrice } = usePrefs()
  const [shippingMethod, setShippingMethod] = useState('standard')
  const quote = useQuote(cart.lines, cart.promoCode, shippingMethod)
  const q = quote.quote

  if (!cart.lines.length) {
    return (
      <section className="page narrow state" data-test="cart-empty">
        <h1>Your cart is empty</h1>
        <p className="muted">Find something for your next adventure.</p>
        <Link to="/products" className="btn" data-test="cart-continue-shopping">Start shopping</Link>
      </section>
    )
  }

  const remove = (line) => {
    cart.remove(line.variantId)
    push(line.name ? `Removed ${line.name} from your cart` : 'Removed an item from your cart', 'info')
  }

  return (
    <div className="page cart" data-test="cart-page">
      <h1>Your cart</h1>
      <div className="cart-layout">
        <section aria-label="Items">
          {!q && quote.status === 'loading' && <Spinner label="Loading your cart" test="cart-loading" />}
          {!q && quote.status === 'error' && <ErrorState test="cart-error" retryTest="cart-retry" message={quote.error?.message} onRetry={quote.retry} />}
          {q && (
            <ul className="cart-lines" data-test="cart-lines">
              {q.lines.filter((line) => !line.name || cart.lines.some((l) => l.variantId === line.variantId)).map((line) => {
                const qty = cart.lines.find((l) => l.variantId === line.variantId)?.qty ?? line.qty

                return line.name
                  ? (
                    <li key={line.variantId} className="cart-line" data-test="cart-line" data-id={line.variantId} data-product-id={line.productId}>
                      <img src={line.image} alt="" width="96" height="96" data-test="cart-line-image" />
                      <div className="cart-line-info">
                        <Link to={`/products/${line.productId}`} data-test="cart-line-name">{line.name}</Link>
                        {Object.keys(line.options).length > 0 && <p className="muted" data-test="cart-line-options">{optionsLabel(line.options)}</p>}
                        <p className="muted">SKU {line.sku} · <Price value={line.price} test="cart-line-price" /> each</p>
                        {!line.available && <p className="field-error" data-test="cart-line-warning">{line.stock > 0 ? `Only ${line.stock} left. Reduce the quantity to check out.` : 'This size is now out of stock.'}</p>}
                      </div>
                      <div className="stepper stepper-small">
                        <button type="button" data-test="cart-line-decrease" aria-label={`Decrease quantity of ${line.name}`} disabled={qty <= 1} onClick={() => cart.setQty(line.variantId, qty - 1)}>−</button>
                        <output data-test="cart-line-qty" aria-live="polite">{qty}</output>
                        <button type="button" data-test="cart-line-increase" aria-label={`Increase quantity of ${line.name}`} disabled={qty >= MAX_LINE_QTY} onClick={() => cart.setQty(line.variantId, qty + 1)}>+</button>
                      </div>
                      <Price value={line.lineTotal} test="cart-line-total" className="price cart-line-total" />
                      <button type="button" className="link-btn" data-test="cart-line-remove" onClick={() => remove(line)}>Remove</button>
                    </li>
                    )
                  : (
                    <li key={`${line.variantId}-missing`} className="cart-line cart-line-missing" data-test="cart-line-unavailable" data-id={line.variantId ?? ''}>
                      <p>{line.error}</p>
                      <button type="button" className="link-btn" data-test="cart-line-remove" onClick={() => remove(line)}>Remove</button>
                    </li>
                    )
              })}
            </ul>
          )}
        </section>

        <aside className="summary" data-test="cart-summary" aria-busy={quote.status === 'loading'} data-state={quote.status}>
          <h2>Order summary</h2>
          <PromoForm />
          {q?.promoError && <p className="field-error" data-test="cart-promo-invalid">{q.promoError}</p>}
          <div className="field">
            <label htmlFor="cart-shipping-method">Shipping estimate</label>
            <select id="cart-shipping-method" value={shippingMethod} onChange={(e) => setShippingMethod(e.target.value)} data-test="cart-shipping-method">
              {SHIPPING_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          {q && (
            <dl className="totals" data-test="cart-totals">
              <div><dt>Items</dt><dd data-test="cart-item-count">{plural(q.itemCount, 'item')}</dd></div>
              <div><dt>Subtotal</dt><dd><Price value={q.subtotal} test="cart-subtotal" /></dd></div>
              {q.discount > 0 && <div><dt>Discount ({q.promo?.code})</dt><dd>−<Price value={q.discount} test="cart-discount" /></dd></div>}
              <div><dt>Shipping</dt><dd data-test="cart-shipping">{q.shipping === 0 ? 'Free' : formatPrice(q.shipping)}</dd></div>
              <div className="total"><dt>Total</dt><dd><Price value={q.total} test="cart-total" /></dd></div>
            </dl>
          )}
          {q && q.shipping > 0 && shippingMethod === 'standard' && (
            <p className="muted small" data-test="cart-free-shipping-hint">Free standard shipping on orders over {formatPrice(100)}.</p>
          )}
          <button type="button" className="btn btn-large btn-block" data-test="cart-checkout" disabled={!q || q.lines.some((l) => !l.available)} onClick={() => navigate('/checkout')}>Check out</button>
          <Link to="/products" className="center block" data-test="cart-keep-shopping">Keep shopping</Link>
        </aside>
      </div>
    </div>
  )
}
