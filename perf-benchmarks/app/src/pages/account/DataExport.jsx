import { useTitle } from '../../lib/hooks.js'
import { useAuth } from '../../state/auth.jsx'

export function DataExport () {
  useTitle('Your data')

  const { user } = useAuth()

  return (
    <section className="card-section" data-test="data-page">
      <h2>Your data</h2>
      <p className="muted">Download a copy of what Fernhill stores about you.</p>
      <div className="download-row">
        <div>
          <h3>Account export</h3>
          <p className="muted">Profile, saved addresses, orders and notifications as JSON (<code>fernhill-export-{user.id}.json</code>).</p>
        </div>
        <a className="btn" href="/api/me/export.json" download data-test="data-export-json">Export my data</a>
      </div>
      <div className="download-row">
        <div>
          <h3>Order history</h3>
          <p className="muted">Every order as a spreadsheet-friendly CSV (<code>fernhill-orders-{user.id}.csv</code>).</p>
        </div>
        <a className="btn btn-ghost" href="/api/me/orders.csv" download data-test="data-export-orders">Download order history</a>
      </div>
    </section>
  )
}
