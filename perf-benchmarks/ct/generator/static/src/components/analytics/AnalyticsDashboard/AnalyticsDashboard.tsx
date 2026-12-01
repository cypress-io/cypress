import { useMemo, useState } from 'react'
import clsx from 'clsx'
import { format, subDays } from 'date-fns'
import { useToggle } from '../../../hooks/useToggle'
import { formatValue, type ValueFormat } from '../../../utils/format'
import * as styles from './AnalyticsDashboard.module.css'

type Metric = 'visitors' | 'conversions' | 'revenue'

interface DailyPoint {
  date: Date
  visitors: number
  conversions: number
  revenue: number
}

const HISTORY_DAYS = 180
const LAST_DAY = new Date(2026, 9, 31)

// A deterministic, gently seasonal series so totals are stable across runs.
export const dailySeries: DailyPoint[] = Array.from({ length: HISTORY_DAYS }, (_, index) => {
  const conversions = 30 + ((index * 11) % 25)

  return {
    date: subDays(LAST_DAY, HISTORY_DAYS - 1 - index),
    visitors: 1200 + ((index * 37) % 400),
    conversions,
    revenue: conversions * (48 + (index % 7)),
  }
})

const RANGES = [
  { days: 7, label: 'Last 7 days' },
  { days: 30, label: 'Last 30 days' },
  { days: 90, label: 'Last 90 days' },
]

const METRICS: Array<{ key: Metric, label: string, format: ValueFormat }> = [
  { key: 'visitors', label: 'Visitors', format: 'number' },
  { key: 'conversions', label: 'Conversions', format: 'number' },
  { key: 'revenue', label: 'Revenue', format: 'currency' },
]

const TOP_PAGES = [
  { path: '/products/1', title: 'Summit Ridge Shell Jacket', share: 0.142 },
  { path: '/products', title: 'All products', share: 0.118 },
  { path: '/journal/winter-layering-guide', title: 'Winter layering guide', share: 0.073 },
  { path: '/products/214', title: 'Ridgeline 2P Tent', share: 0.061 },
  { path: '/cart', title: 'Cart', share: 0.044 },
]

const sum = (points: DailyPoint[], metric: Metric) => points.reduce((total, point) => total + point[metric], 0)

interface AnalyticsDashboardProps {
  initialRangeDays?: 7 | 30 | 90
}

export function AnalyticsDashboard ({ initialRangeDays = 7 }: AnalyticsDashboardProps) {
  const [rangeDays, setRangeDays] = useState<number>(initialRangeDays)
  const [metric, setMetric] = useState<Metric>('visitors')
  const [compare, setCompare] = useState(false)
  const [pagesOpen, togglePages] = useToggle(false)

  const current = useMemo(() => dailySeries.slice(-rangeDays), [rangeDays])
  const previous = useMemo(() => dailySeries.slice(-2 * rangeDays, -rangeDays), [rangeDays])
  const peak = Math.max(...current.map((point) => point[metric]))
  const metricInfo = METRICS.find((item) => item.key === metric) ?? METRICS[0]

  return (
    <section className={styles.dashboard} aria-labelledby="analytics-title">
      <header className={styles.header}>
        <h2 id="analytics-title" className={styles.title}>Store performance</h2>
        <select aria-label="Date range" value={rangeDays} onChange={(event) => setRangeDays(Number(event.target.value))} data-test="analytics-range">
          {RANGES.map((range) => <option key={range.days} value={range.days}>{range.label}</option>)}
        </select>
        <label className={styles.compare}>
          <input type="checkbox" checked={compare} onChange={(event) => setCompare(event.target.checked)} data-test="analytics-compare" />
          Compare to previous period
        </label>
      </header>

      <div className={styles.stats}>
        {METRICS.map((item) => {
          const value = sum(current, item.key)
          const before = sum(previous, item.key)
          const delta = before ? (value - before) / before : 0

          return (
            <article key={item.key} className={styles.stat} data-test="analytics-stat" data-id={item.key}>
              <span className={styles.statLabel}>{item.label}</span>
              <strong className={styles.statValue} data-test="analytics-stat-value">{formatValue(value, item.format)}</strong>
              {compare && (
                <span className={clsx(styles.delta, delta >= 0 ? styles.up : styles.down)} data-test="analytics-stat-delta">
                  {delta >= 0 ? '+' : '−'}{formatValue(Math.abs(delta), 'percent')}
                </span>
              )}
            </article>
          )
        })}
      </div>

      <div className={styles.metricSwitch} role="group" aria-label="Chart metric">
        {METRICS.map((item) => (
          <button
            key={item.key}
            type="button"
            aria-pressed={metric === item.key}
            className={clsx(styles.metricButton, metric === item.key && styles.metricActive)}
            onClick={() => setMetric(item.key)}
            data-test="analytics-metric"
            data-id={item.key}
          >
            {item.label}
          </button>
        ))}
      </div>

      <figure className={styles.chart}>
        <figcaption data-test="analytics-chart-label">Daily {metricInfo.label.toLowerCase()}</figcaption>
        <div className={styles.bars}>
          {current.map((point) => (
            <span
              key={point.date.toISOString()}
              className={styles.bar}
              style={{ height: `${Math.round((point[metric] / peak) * 100)}%` }}
              aria-label={`${format(point.date, 'MMM d')}: ${formatValue(point[metric], metricInfo.format)}`}
              role="img"
              data-test="analytics-bar"
            />
          ))}
        </div>
      </figure>

      <div className={styles.accordion}>
        <button type="button" className={styles.accordionToggle} aria-expanded={pagesOpen} aria-controls="analytics-top-pages" onClick={togglePages} data-test="analytics-top-pages-toggle">
          Top pages
        </button>
        {pagesOpen && (
          <ol id="analytics-top-pages" className={styles.pages} data-test="analytics-top-pages">
            {TOP_PAGES.map((page) => (
              <li key={page.path} className={styles.page} data-test="analytics-page-row">
                <span>{page.title}</span>
                <code>{page.path}</code>
                <span>{formatValue(page.share, 'percent')}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  )
}
