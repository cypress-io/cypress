import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { ErrorState, Field, Price, Spinner, fieldProps } from '../../components/ui.jsx'
import { api } from '../../lib/api.js'
import { optionsLabel } from '../../lib/format.js'
import { COUNTRIES, isValidEmail, isValidPhone, isValidRegion, isValidZip, regionsFor } from '../../lib/geo.js'
import { readJson, useLoad, useTitle, writeJson } from '../../lib/hooks.js'
import { useQuote } from '../../lib/useQuote.js'
import { useCart } from '../../state/cart.jsx'
import { usePrefs } from '../../state/prefs.jsx'

export const CHECKOUT_KEY = 'fh_checkout'
export const ADDRESS_DEBOUNCE_MS = 250

const STEPS = [
  { id: 'shipping', path: '/checkout', label: 'Shipping' },
  { id: 'delivery', path: '/checkout/delivery', label: 'Delivery' },
  { id: 'payment', path: '/checkout/payment', label: 'Payment' },
  { id: 'review', path: '/checkout/review', label: 'Review' },
]

const EMPTY_SHIPPING = { name: '', email: '', phone: '', address1: '', address2: '', city: '', state: '', zip: '', country: 'US' }
const INITIAL = { shipping: EMPTY_SHIPPING, shippingDone: false, shippingMethod: 'standard', deliveryDone: false, payment: null }

const CheckoutContext = createContext(null)
const useCheckout = () => useContext(CheckoutContext)

function validateShipping (s) {
  const e = {}

  if (s.name.trim().length < 2) e.name = 'Enter your full name'
  if (!s.email.trim()) e.email = 'Enter your email address'
  else if (!isValidEmail(s.email)) e.email = 'Enter a valid email address'
  if (!s.phone.trim()) e.phone = 'Enter a phone number'
  else if (!isValidPhone(s.phone)) e.phone = 'Enter a phone number with at least 10 digits'
  if (!s.address1.trim()) e.address1 = 'Enter a street address'
  if (!s.city.trim()) e.city = 'Enter a city'
  if (!COUNTRIES.some((c) => c.code === s.country)) e.country = 'Choose a country'
  else if (!isValidRegion(s.country, s.state)) e.state = s.country === 'CA' ? 'Choose a province' : 'Choose a state'
  if (!s.zip.trim()) e.zip = s.country === 'CA' ? 'Enter a postal code' : 'Enter a ZIP code'
  else if (!isValidZip(s.country, s.zip)) e.zip = s.country === 'CA' ? 'Enter a valid postal code' : 'Enter a valid ZIP code'

  return e
}

function Steps () {
  const { pathname } = useLocation()
  const current = STEPS.findIndex((s) => s.path === pathname.replace(/\/$/, ''))

  return (
    <ol className="steps" data-test="checkout-steps">
      {STEPS.map((s, i) => {
        const state = i < current ? 'complete' : i === current ? 'current' : 'upcoming'

        return <li key={s.id} data-test="checkout-step" data-id={s.id} data-state={state} aria-current={state === 'current' ? 'step' : undefined}><span>{i + 1}</span>{s.label}</li>
      })}
    </ol>
  )
}

function AddressAutocomplete ({ value, onChange, onPick, error }) {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState([])
  const [active, setActive] = useState(-1)
  const [loading, setLoading] = useState(false)
  const typed = useRef(false)
  const inputRef = useRef(null)

  useEffect(() => {
    if (!typed.current) return undefined

    const q = value.trim()

    if (q.length < 3) {
      setItems([])
      setOpen(false)

      return undefined
    }

    let stale = false
    const id = setTimeout(() => {
      setLoading(true)
      api(`/api/address/suggest?q=${encodeURIComponent(q)}`)
        .then((data) => {
          if (stale) return

          setItems(data.suggestions)
          setActive(-1)
          // A search that finishes after the shopper has moved on must not
          // open the list over the fields they are now filling in.
          setOpen(document.activeElement === inputRef.current)
        })
        .catch(() => !stale && setItems([]))
        .finally(() => !stale && setLoading(false))
    }, ADDRESS_DEBOUNCE_MS)

    return () => {
      stale = true
      clearTimeout(id)
    }
  }, [value])

  const pick = (s) => {
    typed.current = false
    setOpen(false)
    setItems([])
    onPick(s)
  }

  const onKeyDown = (e) => {
    if (!open || !items.length) return

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => (i + 1) % items.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => (i <= 0 ? items.length - 1 : i - 1))
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault()
      pick(items[active])
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <Field id="checkout-address1" label="Street address" error={error} errorTest="checkout-error-address1" className="autocomplete">
      <input
        ref={inputRef}
        type="text"
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open && items.length > 0}
        aria-controls="checkout-address-suggestions"
        aria-activedescendant={active >= 0 ? `address-suggestion-${active}` : undefined}
        value={value}
        onChange={(e) => { typed.current = true; onChange(e.target.value) }}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
        {...fieldProps('checkout-address1', 'checkout-address1', error)}
      />
      {loading && <span className="input-spinner" data-test="checkout-address-loading" aria-hidden="true" />}
      {open && items.length > 0 && (
        <ul id="checkout-address-suggestions" className="suggestions" role="listbox" data-test="checkout-address-suggestions">
          {items.map((s, i) => (
            <li key={s.id} id={`address-suggestion-${i}`} role="option" aria-selected={i === active} data-test="checkout-address-suggestion" data-id={s.id} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(s)}>
              <strong>{s.line1}</strong> <span className="muted">{s.city}, {s.state} {s.zip}</span>
            </li>
          ))}
        </ul>
      )}
    </Field>
  )
}

function ShippingStep () {
  useTitle('Checkout: Shipping')

  const { data, update } = useCheckout()
  const navigate = useNavigate()
  const addresses = useLoad('/api/me/addresses')
  const [form, setForm] = useState(data.shipping)
  const [errors, setErrors] = useState({})
  const [saved, setSaved] = useState('')

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value, ...(key === 'country' ? { state: '' } : {}) }))
  const regions = regionsFor(form.country)

  // Keep what was typed even if the shopper leaves this step without continuing.
  useEffect(() => {
    update({ shipping: form })
  }, [form]) // eslint-disable-line react-hooks/exhaustive-deps

  const applySaved = (id) => {
    setSaved(id)

    const a = addresses.data?.items.find((x) => String(x.id) === id)

    if (a) {
      setForm((f) => ({ ...f, name: a.name, phone: a.phone, address1: a.line1, address2: a.line2, city: a.city, state: a.state, zip: a.zip, country: a.country }))
      setErrors({})
    }
  }

  const submit = (e) => {
    e.preventDefault()

    const next = validateShipping(form)

    setErrors(next)

    if (Object.keys(next).length) {
      document.getElementById(`checkout-${Object.keys(next)[0]}`)?.focus()

      return
    }

    update({ shipping: form, shippingDone: true })
    navigate('/checkout/delivery')
  }

  return (
    <form onSubmit={submit} noValidate data-test="checkout-shipping-form" className="checkout-form">
      <h2>Shipping address</h2>
      {addresses.status === 'ready' && addresses.data.items.length > 0 && (
        <div className="field">
          <label htmlFor="checkout-saved-address">Use a saved address</label>
          <select id="checkout-saved-address" value={saved} onChange={(e) => applySaved(e.target.value)} data-test="checkout-saved-address">
            <option value="">Enter a new address</option>
            {addresses.data.items.map((a) => <option key={a.id} value={a.id}>{a.label}: {a.line1}, {a.city}</option>)}
          </select>
        </div>
      )}
      <div className="form-grid">
        <Field id="checkout-name" label="Full name" error={errors.name} errorTest="checkout-error-name">
          <input type="text" autoComplete="name" value={form.name} onChange={set('name')} {...fieldProps('checkout-name', 'checkout-name', errors.name)} />
        </Field>
        <Field id="checkout-email" label="Email" error={errors.email} errorTest="checkout-error-email">
          <input type="email" autoComplete="email" value={form.email} onChange={set('email')} {...fieldProps('checkout-email', 'checkout-email', errors.email)} />
        </Field>
        <Field id="checkout-phone" label="Phone" error={errors.phone} errorTest="checkout-error-phone" hint="For delivery questions only">
          <input type="tel" autoComplete="tel" value={form.phone} onChange={set('phone')} {...fieldProps('checkout-phone', 'checkout-phone', errors.phone)} />
        </Field>
        <AddressAutocomplete
          value={form.address1}
          error={errors.address1}
          onChange={(address1) => setForm((f) => ({ ...f, address1 }))}
          onPick={(s) => setForm((f) => ({ ...f, address1: s.line1, city: s.city, state: s.state, zip: s.zip, country: s.country }))}
        />
        <Field id="checkout-address2" label="Apartment, suite, etc. (optional)">
          <input type="text" autoComplete="address-line2" value={form.address2} onChange={set('address2')} {...fieldProps('checkout-address2', 'checkout-address2')} />
        </Field>
        <Field id="checkout-city" label="City" error={errors.city} errorTest="checkout-error-city">
          <input type="text" autoComplete="address-level2" value={form.city} onChange={set('city')} {...fieldProps('checkout-city', 'checkout-city', errors.city)} />
        </Field>
        <Field id="checkout-country" label="Country" error={errors.country} errorTest="checkout-error-country">
          <select value={form.country} onChange={set('country')} {...fieldProps('checkout-country', 'checkout-country', errors.country)}>
            {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </select>
        </Field>
        <Field id="checkout-state" label={form.country === 'CA' ? 'Province' : 'State'} error={errors.state} errorTest="checkout-error-state">
          <select value={form.state} onChange={set('state')} {...fieldProps('checkout-state', 'checkout-state', errors.state)}>
            <option value="">{form.country === 'CA' ? 'Select a province' : 'Select a state'}</option>
            {regions.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </Field>
        <Field id="checkout-zip" label={form.country === 'CA' ? 'Postal code' : 'ZIP code'} error={errors.zip} errorTest="checkout-error-zip">
          <input type="text" autoComplete="postal-code" value={form.zip} onChange={set('zip')} {...fieldProps('checkout-zip', 'checkout-zip', errors.zip)} />
        </Field>
      </div>
      <div className="form-actions">
        <Link to="/cart" className="btn btn-ghost" data-test="checkout-back-to-cart">Back to cart</Link>
        <button type="submit" className="btn" data-test="checkout-continue-shipping">Continue to delivery</button>
      </div>
    </form>
  )
}

function DeliveryStep ({ quote }) {
  useTitle('Checkout: Delivery')

  const { data, update } = useCheckout()
  const navigate = useNavigate()
  const { formatPrice } = usePrefs()
  const subtotal = quote ? quote.subtotal - quote.discount : null
  const rates = useLoad(subtotal === null ? null : `/api/shipping/rates?subtotal=${subtotal.toFixed(2)}`)

  const submit = (e) => {
    e.preventDefault()
    update({ deliveryDone: true })
    navigate('/checkout/payment')
  }

  return (
    <form onSubmit={submit} data-test="checkout-delivery-form" className="checkout-form">
      <h2>Delivery method</h2>
      {(rates.status === 'loading' || rates.status === 'idle') && <Spinner label="Loading delivery options" test="checkout-rates-loading" />}
      {rates.status === 'error' && <ErrorState test="checkout-rates-error" retryTest="checkout-rates-retry" message="Delivery options are unavailable right now." onRetry={rates.reload} />}
      {rates.status === 'ready' && (
        <fieldset className="radio-cards" data-test="checkout-shipping-methods">
          <legend className="visually-hidden">Delivery method</legend>
          {rates.data.rates.map((r) => (
            <label key={r.id} className={`radio-card ${data.shippingMethod === r.id ? 'selected' : ''}`}>
              <input type="radio" name="shipping-method" value={r.id} checked={data.shippingMethod === r.id} onChange={() => update({ shippingMethod: r.id })} data-test="checkout-shipping-method" data-id={r.id} />
              <span className="radio-card-label"><strong>{r.label}</strong><span className="muted">{r.description}</span></span>
              <span data-test="checkout-shipping-price" data-id={r.id}>{r.price === 0 ? 'Free' : formatPrice(r.price)}</span>
            </label>
          ))}
        </fieldset>
      )}
      <div className="form-actions">
        <Link to="/checkout" className="btn btn-ghost" data-test="checkout-back">Back</Link>
        <button type="submit" className="btn" data-test="checkout-continue-delivery" disabled={rates.status !== 'ready'}>Continue to payment</button>
      </div>
    </form>
  )
}

function PaymentStep () {
  useTitle('Checkout: Payment')

  const { data, update } = useCheckout()
  const navigate = useNavigate()
  const [error, setError] = useState(null)

  useEffect(() => {
    const onMessage = (e) => {
      if (e.origin !== window.location.origin || e.data?.type !== 'payment:tokenized') return

      update({ payment: { token: e.data.token, brand: e.data.brand ?? 'Card', last4: e.data.last4 ?? '' } })
      setError(null)
    }

    window.addEventListener('message', onMessage)

    return () => window.removeEventListener('message', onMessage)
  }, [update])

  const submit = (e) => {
    e.preventDefault()

    if (!data.payment) {
      setError('Enter your card details and press Pay to continue')

      return
    }

    navigate('/checkout/review')
  }

  return (
    <form onSubmit={submit} data-test="checkout-payment-form" className="checkout-form">
      <h2>Payment</h2>
      <p className="muted">Card details are entered in a secure payment form and never touch our servers in plain text.</p>
      <iframe src="/payment-frame.html" title="Secure card payment" className="payment-frame" data-test="checkout-payment-frame" />
      {data.payment && <p className="alert alert-success" role="status" data-test="checkout-payment-status">{data.payment.brand} ending in {data.payment.last4} is ready to use</p>}
      {error && <p className="field-error" role="alert" data-test="checkout-error-payment">{error}</p>}
      <div className="form-actions">
        <Link to="/checkout/delivery" className="btn btn-ghost" data-test="checkout-back">Back</Link>
        <button type="submit" className="btn" data-test="checkout-continue-payment">Review order</button>
      </div>
    </form>
  )
}

function ReviewStep ({ quote, onPlaced }) {
  useTitle('Checkout: Review')

  const { data } = useCheckout()
  const cart = useCart()
  const [state, setState] = useState({ status: 'idle', error: null })
  const s = data.shipping

  const place = async () => {
    setState({ status: 'submitting', error: null })

    try {
      const order = await api('/api/orders', {
        method: 'POST',
        body: { lines: cart.lines, promoCode: cart.promoCode || undefined, shippingMethod: data.shippingMethod, shippingAddress: s, paymentToken: data.payment?.token },
      })

      onPlaced(order)
    } catch (err) {
      setState({ status: 'error', error: err })
    }
  }

  const err = state.error

  return (
    <div className="checkout-form" data-test="checkout-review">
      <h2>Review your order</h2>
      {err && (
        <div className="alert alert-error" role="alert" data-test="checkout-error" data-status={err.status}>
          {err.status === 402
            ? <>Your card was declined. <Link to="/checkout/payment" data-test="checkout-error-payment-link">Try a different card</Link></>
            : err.message}
        </div>
      )}
      <div className="review-grid">
        <section data-test="checkout-review-address">
          <h3>Ship to <Link to="/checkout" className="small" data-test="checkout-edit-shipping">Edit</Link></h3>
          <address>
            {s.name}<br />{s.address1}{s.address2 ? <><br />{s.address2}</> : null}<br />{s.city}, {s.state} {s.zip}<br />{s.country}<br />{s.email} · {s.phone}
          </address>
        </section>
        <section data-test="checkout-review-delivery">
          <h3>Delivery <Link to="/checkout/delivery" className="small" data-test="checkout-edit-delivery">Edit</Link></h3>
          <p data-test="checkout-review-shipping-method">{data.shippingMethod.charAt(0).toUpperCase() + data.shippingMethod.slice(1)}</p>
        </section>
        <section data-test="checkout-review-payment">
          <h3>Payment <Link to="/checkout/payment" className="small" data-test="checkout-edit-payment">Edit</Link></h3>
          <p>{data.payment ? `${data.payment.brand} ending in ${data.payment.last4}` : 'No card yet'}</p>
        </section>
      </div>
      {quote && (
        <ul className="review-lines">
          {quote.lines.filter((l) => l.name).map((l) => (
            <li key={l.variantId} data-test="checkout-review-line" data-id={l.variantId}>
              <span>{l.qty} × {l.name}{Object.keys(l.options).length ? ` (${optionsLabel(l.options)})` : ''}</span>
              <Price value={l.lineTotal} test="checkout-review-line-total" />
            </li>
          ))}
        </ul>
      )}
      <div className="form-actions">
        <Link to="/checkout/payment" className="btn btn-ghost" data-test="checkout-back">Back</Link>
        <button type="button" className="btn btn-large" data-test="checkout-place-order" disabled={state.status === 'submitting' || !data.payment || !quote} onClick={place}>
          {state.status === 'submitting' ? 'Placing order…' : 'Place order'}
        </button>
      </div>
    </div>
  )
}

function Summary ({ quote, status }) {
  const { formatPrice } = usePrefs()

  return (
    <aside className="summary" data-test="checkout-summary" data-state={status} aria-busy={status === 'loading'}>
      <h2>Order summary</h2>
      {!quote && <Spinner label="Loading totals" />}
      {quote && (
        <>
          <ul className="summary-lines">
            {quote.lines.filter((l) => l.name).map((l) => (
              <li key={l.variantId} data-test="checkout-summary-line" data-id={l.variantId}>
                <span>{l.qty} × {l.name}</span>
                <Price value={l.lineTotal} />
              </li>
            ))}
          </ul>
          <dl className="totals">
            <div><dt>Subtotal</dt><dd><Price value={quote.subtotal} test="checkout-summary-subtotal" /></dd></div>
            {quote.discount > 0 && <div><dt>Discount ({quote.promo?.code})</dt><dd>−<Price value={quote.discount} test="checkout-summary-discount" /></dd></div>}
            <div><dt>Shipping</dt><dd data-test="checkout-summary-shipping">{quote.shipping === 0 ? 'Free' : formatPrice(quote.shipping)}</dd></div>
            <div className="total"><dt>Total</dt><dd><Price value={quote.total} test="checkout-summary-total" /></dd></div>
          </dl>
        </>
      )}
    </aside>
  )
}

function CheckoutEmpty () {
  useTitle('Checkout')

  return (
    <section className="page narrow state" data-test="checkout-empty">
      <h1>Your cart is empty</h1>
      <p className="muted">Add something to your cart before checking out.</p>
      <Link to="/products" className="btn" data-test="checkout-empty-shop">Browse gear</Link>
    </section>
  )
}

export function Checkout () {
  const cart = useCart()
  const navigate = useNavigate()
  const [data, setData] = useState(() => ({ ...INITIAL, ...readJson(window.sessionStorage, CHECKOUT_KEY, {}) }))
  const placed = useRef(false)
  const quote = useQuote(cart.lines, cart.promoCode, data.shippingMethod)

  const update = useRef((patch) => {
    setData((d) => {
      const next = { ...d, ...patch }

      writeJson(window.sessionStorage, CHECKOUT_KEY, next)

      return next
    })
  }).current

  if (!cart.lines.length && !placed.current) return <CheckoutEmpty />

  const onPlaced = (order) => {
    placed.current = true
    window.sessionStorage.removeItem(CHECKOUT_KEY)
    navigate(`/orders/${order.id}/confirmation`, { replace: true })
    cart.clear()
    cart.setPromo(null)
  }

  return (
    <CheckoutContext.Provider value={{ data, update }}>
      <div className="page checkout" data-test="checkout-page">
        <h1>Checkout</h1>
        <Steps />
        <div className="checkout-layout">
          <div>
            <Routes>
              <Route index element={<ShippingStep />} />
              <Route path="delivery" element={data.shippingDone ? <DeliveryStep quote={quote.quote} /> : <Navigate to="/checkout" replace />} />
              <Route path="payment" element={data.shippingDone && data.deliveryDone ? <PaymentStep /> : <Navigate to="/checkout" replace />} />
              <Route path="review" element={data.shippingDone && data.deliveryDone && data.payment ? <ReviewStep quote={quote.quote} onPlaced={onPlaced} /> : <Navigate to={data.shippingDone && data.deliveryDone ? '/checkout/payment' : '/checkout'} replace />} />
              <Route path="*" element={<Navigate to="/checkout" replace />} />
            </Routes>
          </div>
          <Summary quote={quote.quote} status={quote.status} />
        </div>
      </div>
    </CheckoutContext.Provider>
  )
}
