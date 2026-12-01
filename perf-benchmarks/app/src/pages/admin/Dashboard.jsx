import { useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ErrorState, Spinner } from '../../components/ui.jsx'
import { formatNumber } from '../../lib/format.js'
import { useLoad, useTitle } from '../../lib/hooks.js'
import { usePrefs } from '../../state/prefs.jsx'

const RANGES = [['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['90d', 'Last 90 days']]

function delta (cur, prev) {
  if (!prev) return { text: '—', trend: 'flat' }

  const pct = ((cur - prev) / prev) * 100

  return { text: `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`, trend: pct > 0.05 ? 'up' : pct < -0.05 ? 'down' : 'flat' }
}

// Bar chart of daily revenue, drawn by hand on a <canvas>.
function SalesChart ({ series, formatPrice, theme }) {
  const ref = useRef(null)

  useEffect(() => {
    const canvas = ref.current

    if (!canvas) return undefined

    const draw = () => {
      const dpr = window.devicePixelRatio || 1
      const width = canvas.clientWidth
      const height = canvas.clientHeight

      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)

      const ctx = canvas.getContext('2d')
      const styles = getComputedStyle(canvas)
      const fg = styles.getPropertyValue('--fg').trim() || '#1b1f23'
      const muted = styles.getPropertyValue('--muted').trim() || '#57606a'
      const accent = styles.getPropertyValue('--accent').trim() || '#2a6f5b'
      const pad = { top: 16, right: 12, bottom: 28, left: 64 }
      const plotW = width - pad.left - pad.right
      const plotH = height - pad.top - pad.bottom
      const max = Math.max(1, ...series.map((d) => d.revenue))
      const step = plotW / Math.max(1, series.length)

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)
      ctx.font = '12px system-ui, sans-serif'
      ctx.strokeStyle = muted
      ctx.globalAlpha = 0.25

      for (let i = 0; i <= 4; i++) {
        const y = pad.top + plotH - (plotH * i) / 4

        ctx.beginPath()
        ctx.moveTo(pad.left, y)
        ctx.lineTo(width - pad.right, y)
        ctx.stroke()
      }

      ctx.globalAlpha = 1
      ctx.fillStyle = muted
      ctx.textAlign = 'right'
      ctx.textBaseline = 'middle'

      for (let i = 0; i <= 4; i++) {
        ctx.fillText(formatPrice((max * i) / 4).replace(/\.\d+$/, ''), pad.left - 8, pad.top + plotH - (plotH * i) / 4)
      }

      ctx.fillStyle = accent
      series.forEach((d, i) => {
        const h = (d.revenue / max) * plotH
        const w = Math.max(1, step * 0.7)

        ctx.fillRect(pad.left + i * step + (step - w) / 2, pad.top + plotH - h, w, h)
      })

      ctx.fillStyle = fg
      ctx.textAlign = 'center'
      ctx.textBaseline = 'top'

      const every = Math.ceil(series.length / 7)

      series.forEach((d, i) => {
        if (i % every === 0) ctx.fillText(d.date.slice(5), pad.left + i * step + step / 2, pad.top + plotH + 8)
      })
    }

    draw()

    const ro = new ResizeObserver(draw)

    ro.observe(canvas)

    return () => ro.disconnect()
  }, [series, formatPrice, theme])

  const total = series.reduce((s, d) => s + d.revenue, 0)

  return (
    <canvas
      ref={ref}
      className="chart"
      data-test="admin-sales-chart"
      data-points={series.length}
      data-total={total.toFixed(2)}
      role="img"
      aria-label={`Daily revenue for ${series.length} days, ${formatPrice(total)} in total`}
    />
  )
}

export function Dashboard () {
  useTitle('Back office')

  const [params, setParams] = useSearchParams()
  const range = RANGES.some(([r]) => r === params.get('range')) ? params.get('range') : '30d'
  const stats = useLoad(`/api/admin/stats?range=${range}`)
  const { formatPrice, theme } = usePrefs()
  const s = stats.data?.range === range ? stats.data : null

  const kpis = s && [
    ['revenue', 'Revenue', formatPrice(s.revenue), delta(s.revenue, s.previous.revenue)],
    ['orders', 'Orders', formatNumber(s.orders), delta(s.orders, s.previous.orders)],
    ['aov', 'Average order', formatPrice(s.averageOrderValue), delta(s.averageOrderValue, s.previous.averageOrderValue)],
    ['customers', 'Customers', formatNumber(s.customers), delta(s.customers, s.previous.customers)],
  ]

  return (
    <div className="stack" data-test="admin-dashboard">
      <div className="section-head">
        <h1>Dashboard</h1>
        <div className="results-controls">
          <label htmlFor="admin-range">Range</label>
          <select id="admin-range" value={range} onChange={(e) => setParams({ range: e.target.value })} data-test="admin-range">
            {RANGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
      </div>
      {stats.status === 'error' && <ErrorState test="admin-stats-error" retryTest="admin-stats-retry" message="Stats are unavailable right now." onRetry={stats.reload} />}
      {!s && stats.status !== 'error' && <Spinner label="Loading stats" test="admin-stats-loading" />}
      {s && (
        <>
          <div className="kpis" data-test="admin-kpis">
            {kpis.map(([id, label, value, d]) => (
              <div key={id} className="kpi" data-test="admin-kpi" data-id={id}>
                <p className="muted">{label}</p>
                <p className="kpi-value" data-test="admin-kpi-value">{value}</p>
                <p className={`kpi-delta ${d.trend}`} data-test="admin-kpi-delta" data-trend={d.trend}>{d.text} <span className="muted">vs previous period</span></p>
              </div>
            ))}
          </div>
          <section className="card-section">
            <h2>Revenue by day</h2>
            <SalesChart series={s.series} formatPrice={formatPrice} theme={theme} />
          </section>
          <section className="card-section">
            <h2>Orders by status</h2>
            <ul className="status-counts" data-test="admin-status-counts">
              {Object.entries(s.statusCounts).map(([status, n]) => (
                <li key={status} data-test="admin-status-count" data-id={status}><span className={`status status-${status}`}>{status}</span> <strong>{formatNumber(n)}</strong></li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  )
}
