import { Link, Navigate, useLocation } from 'react-router-dom'
import { useTitle } from '../lib/hooks.js'
import { useAuth } from '../state/auth.jsx'
import { usePrefs } from '../state/prefs.jsx'

export function Price ({ value, test, className = 'price', from = false }) {
  const { formatPrice } = usePrefs()

  return (
    <span className={className}>
      {from && <span className="price-from">From </span>}
      <span data-test={test}>{formatPrice(value)}</span>
    </span>
  )
}

export function Stars ({ rating, count, test, compact = false }) {
  if (rating == null) {
    return <span className="stars stars-empty" data-test={test} data-rating="" aria-label="No reviews yet">No reviews yet</span>
  }

  const full = Math.round(rating)

  return (
    <span className="stars" data-test={test} data-rating={rating} aria-label={`Rated ${rating} out of 5 from ${count} review${count === 1 ? '' : 's'}`}>
      <span className="stars-glyphs" aria-hidden="true">{'★'.repeat(full)}<span className="stars-off">{'★'.repeat(5 - full)}</span></span>
      <span className="stars-text">{rating.toFixed(1)}{compact ? '' : ` (${count})`}</span>
    </span>
  )
}

export function Field ({ id, label, error, errorTest, hint, children, className = '' }) {
  return (
    <div className={`field ${error ? 'field-invalid' : ''} ${className}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && !error && <p className="field-hint" id={`${id}-hint`}>{hint}</p>}
      {error && <p className="field-error" id={`${id}-error`} data-test={errorTest} role="alert">{error}</p>}
    </div>
  )
}

// Props for an input wired to <Field>: id, data-test and aria attributes.
export const fieldProps = (id, test, error) => ({
  id,
  name: id,
  'data-test': test,
  'aria-invalid': error ? 'true' : undefined,
  'aria-describedby': error ? `${id}-error` : undefined,
})

export function Spinner ({ label = 'Loading', test }) {
  return <span className="spinner" role="status" aria-label={label} data-test={test} />
}

export function ProductCardSkeleton () {
  return (
    <div className="card card-skeleton" aria-hidden="true">
      <div className="skeleton skeleton-image" />
      <div className="skeleton skeleton-line" />
      <div className="skeleton skeleton-line short" />
    </div>
  )
}

export function ErrorState ({ test, retryTest, message, onRetry }) {
  return (
    <div className="state state-error" data-test={test} role="alert">
      <h2>Something went wrong</h2>
      <p>{message ?? 'We couldn\'t load this right now.'}</p>
      {onRetry && <button type="button" className="btn" data-test={retryTest} onClick={onRetry}>Try again</button>}
    </div>
  )
}

export function RequireAuth ({ children }) {
  const { status, user } = useAuth()
  const location = useLocation()

  if (status === 'loading') return <div className="page-loading" data-test="auth-loading"><Spinner label="Checking your session" /></div>
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />

  return children
}

export function RequireAdmin ({ children }) {
  const { status, user } = useAuth()
  const location = useLocation()

  if (status === 'loading') return <div className="page-loading" data-test="auth-loading"><Spinner label="Checking your session" /></div>
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />
  if (user.role !== 'admin') return <Forbidden />

  return children
}

export function Forbidden () {
  useTitle('Access denied')

  return (
    <section className="page narrow state" data-test="forbidden">
      <p className="eyebrow">Error 403</p>
      <h1>You don't have access to this page</h1>
      <p>The back office is only available to Fernhill staff. If you think this is a mistake, contact your administrator.</p>
      <Link className="btn" to="/" data-test="forbidden-home">Back to the shop</Link>
    </section>
  )
}
