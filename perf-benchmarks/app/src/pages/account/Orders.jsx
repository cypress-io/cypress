import { Link, useParams } from 'react-router-dom'
import { ErrorState, Price, Spinner } from '../../components/ui.jsx'
import { formatDate, formatDateTime } from '../../lib/format.js'
import { useLoad, useTitle } from '../../lib/hooks.js'
import { OrderSummaryView } from '../OrderConfirmation.jsx'

export function OrderHistory () {
  useTitle('Order history')

  const orders = useLoad('/api/me/orders')

  if (orders.status === 'loading' && !orders.data) return <Spinner label="Loading orders" test="account-orders-loading" />
  if (orders.status === 'error') return <ErrorState test="account-orders-error" retryTest="account-orders-retry" onRetry={orders.reload} />

  const items = orders.data.items

  return (
    <section className="card-section" data-test="account-orders">
      <h2>Order history</h2>
      {items.length === 0
        ? <p className="state" data-test="account-orders-empty">You haven't placed any orders yet. <Link to="/products">Start shopping</Link></p>
        : (
          <table className="table" data-test="account-orders-table">
            <thead><tr><th scope="col">Order</th><th scope="col">Date</th><th scope="col">Items</th><th scope="col">Status</th><th scope="col" className="num">Total</th></tr></thead>
            <tbody>
              {items.map((o) => (
                <tr key={o.id} data-test="account-order-row" data-id={o.id} data-status={o.status}>
                  <td><Link to={`/account/orders/${o.id}`} data-test="account-order-link">#{o.id}</Link></td>
                  <td data-test="account-order-date">{formatDate(o.createdAt)}</td>
                  <td>{o.itemCount}</td>
                  <td><span className={`status status-${o.status}`} data-test="account-order-status">{o.status}</span></td>
                  <td className="num"><Price value={o.total} test="account-order-total" /></td>
                </tr>
              ))}
            </tbody>
          </table>
          )}
    </section>
  )
}

export function OrderDetail () {
  const { id } = useParams()
  const order = useLoad(`/api/orders/${encodeURIComponent(id)}`)

  useTitle(`Order #${id}`)

  if (order.error?.status === 404) return <p className="state" data-test="order-detail-not-found">We couldn't find order #{id}. <Link to="/account/orders">Back to your orders</Link></p>
  if (order.status === 'error') return <ErrorState test="order-detail-error" retryTest="order-detail-retry" onRetry={order.reload} />
  if (!order.data) return <Spinner label="Loading order" test="order-detail-loading" />

  const o = order.data

  return (
    <section className="card-section" data-test="order-detail" data-id={o.id}>
      <p><Link to="/account/orders" data-test="order-detail-back">← All orders</Link></p>
      <h2>Order #<span data-test="order-detail-id">{o.id}</span></h2>
      <p className="muted">Placed {formatDateTime(o.createdAt)} · <span className={`status status-${o.status}`} data-test="order-detail-status">{o.status}</span></p>
      <OrderSummaryView order={o} test="order-detail" />
    </section>
  )
}
