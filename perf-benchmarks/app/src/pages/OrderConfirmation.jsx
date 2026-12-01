import { Link, useParams } from 'react-router-dom'
import { ErrorState, Price, Spinner } from '../components/ui.jsx'
import { formatDateTime, optionsLabel } from '../lib/format.js'
import { useLoad, useTitle } from '../lib/hooks.js'

export function OrderSummaryView ({ order, test }) {
  const a = order.shippingAddress

  return (
    <div className="order-view" data-test={test}>
      <ul className="review-lines">
        {order.items.map((i) => (
          <li key={i.variantId} data-test={`${test}-line`} data-id={i.variantId}>
            <img src={i.image} alt="" width="56" height="56" />
            <span>{i.qty} × {i.name}{Object.keys(i.options).length ? ` (${optionsLabel(i.options)})` : ''}<br /><span className="muted small">SKU {i.sku}</span></span>
            <Price value={i.price * i.qty} />
          </li>
        ))}
      </ul>
      <div className="review-grid">
        <section>
          <h3>Shipping to</h3>
          <address data-test={`${test}-address`}>{a.name}<br />{a.line1}{a.line2 ? <><br />{a.line2}</> : null}<br />{a.city}, {a.state} {a.zip}<br />{a.country}</address>
        </section>
        <section>
          <h3>Delivery</h3>
          <p data-test={`${test}-shipping-method`}>{order.shippingMethod.charAt(0).toUpperCase() + order.shippingMethod.slice(1)}</p>
          <h3>Payment</h3>
          <p data-test={`${test}-payment`}>{order.payment.brand} ending in {order.payment.last4}</p>
        </section>
        <dl className="totals">
          <div><dt>Subtotal</dt><dd><Price value={order.subtotal} test={`${test}-subtotal`} /></dd></div>
          {order.discount > 0 && <div><dt>Discount{order.promoCode ? ` (${order.promoCode})` : ''}</dt><dd>−<Price value={order.discount} test={`${test}-discount`} /></dd></div>}
          <div><dt>Shipping</dt><dd>{order.shipping === 0 ? <span data-test={`${test}-shipping`}>Free</span> : <Price value={order.shipping} test={`${test}-shipping`} />}</dd></div>
          <div className="total"><dt>Total</dt><dd><Price value={order.total} test={`${test}-total`} /></dd></div>
        </dl>
      </div>
    </div>
  )
}

export function OrderConfirmation () {
  const { id } = useParams()
  const result = useLoad(`/api/orders/${encodeURIComponent(id)}`)
  const order = result.status === 'ready' ? result.data : null

  useTitle(order ? `Order #${order.id} confirmed` : 'Order confirmation')

  if (result.error?.status === 404) {
    return (
      <section className="page narrow state" data-test="confirmation-not-found">
        <h1>Order not found</h1>
        <Link to="/account/orders" className="btn">View your orders</Link>
      </section>
    )
  }

  if (result.status === 'error') return <div className="page"><ErrorState test="confirmation-error" retryTest="confirmation-retry" onRetry={result.reload} /></div>
  if (!order) return <div className="page page-loading"><Spinner label="Loading your order" test="confirmation-loading" /></div>

  return (
    <section className="page narrow" data-test="confirmation">
      <p className="eyebrow">Order confirmed</p>
      <h1 data-test="confirmation-title">Thank you, {order.shippingAddress.name.split(' ')[0]}!</h1>
      <p className="lead">
        Your order <strong>#<span data-test="confirmation-order-id">{order.id}</span></strong> was placed on {formatDateTime(order.createdAt)}.
        We've sent a confirmation to <strong data-test="confirmation-email">{order.email}</strong>.
      </p>
      <p>Status: <span className={`status status-${order.status}`} data-test="confirmation-status">{order.status}</span></p>
      <OrderSummaryView order={order} test="confirmation" />
      <div className="form-actions">
        <Link to={`/account/orders/${order.id}`} className="btn btn-ghost" data-test="confirmation-view-order">View order</Link>
        <Link to="/products" className="btn" data-test="confirmation-continue">Continue shopping</Link>
      </div>
    </section>
  )
}
