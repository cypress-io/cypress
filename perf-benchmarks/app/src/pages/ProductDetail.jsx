import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { ErrorState, Field, Price, Spinner, Stars, fieldProps } from '../components/ui.jsx'
import { api } from '../lib/api.js'
import { formatDate, plural } from '../lib/format.js'
import { readJson, slugifyOption, useLoad, useTitle, writeJson } from '../lib/hooks.js'
import { useAuth } from '../state/auth.jsx'
import { useCart } from '../state/cart.jsx'
import { useToasts } from '../state/toasts.jsx'

export const RECENT_KEY = 'fh_recent'
const MAX_RECENT = 8
const MAX_QTY = 10
const LOW_STOCK = 5

function rememberViewed (id) {
  const list = readJson(window.localStorage, RECENT_KEY, [])
  const next = [id, ...(Array.isArray(list) ? list.filter((x) => x !== id && Number.isInteger(x)) : [])].slice(0, MAX_RECENT)

  writeJson(window.localStorage, RECENT_KEY, next)

  return next
}

const matches = (variant, selection) => Object.entries(selection).every(([k, v]) => variant.options[k] === v)

function firstSelection (product) {
  const v = product.variants.find((x) => x.inStock) ?? product.variants[0]

  return { ...v.options }
}

function Gallery ({ product }) {
  const [index, setIndex] = useState(0)

  useEffect(() => setIndex(0), [product.id])

  return (
    <div className="gallery" data-test="product-gallery">
      <img className="gallery-main" src={product.images[index]} alt={`${product.name}, image ${index + 1} of ${product.images.length}`} width="800" height="800" data-test="product-main-image" data-index={index + 1} />
      {product.images.length > 1 && (
        <div className="gallery-thumbs" role="group" aria-label="Product images">
          {product.images.map((src, i) => (
            <button key={src} type="button" className="thumb" data-test="product-thumb" data-id={i + 1} aria-pressed={i === index} aria-label={`Show image ${i + 1}`} onClick={() => setIndex(i)}>
              <img src={src} alt="" width="120" height="120" />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function stockLabel (variant) {
  if (!variant || variant.stock <= 0) return ['out-of-stock', 'Out of stock']
  if (variant.stock <= LOW_STOCK) return ['low-stock', `Only ${variant.stock} left`]

  return ['in-stock', 'In stock']
}

function BuyBox ({ product }) {
  const cart = useCart()
  const { push } = useToasts()
  const [selection, setSelection] = useState(() => firstSelection(product))
  const [qty, setQty] = useState(1)

  useEffect(() => {
    setSelection(firstSelection(product))
    setQty(1)
  }, [product.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const variant = product.variants.find((v) => matches(v, selection))
  const maxQty = Math.max(1, Math.min(MAX_QTY, variant?.stock ?? 0))
  const [stockState, stockText] = stockLabel(variant)

  useEffect(() => {
    setQty((q) => Math.min(q, maxQty))
  }, [maxQty])

  // A value is available when some in-stock variant has it together with the
  // other options as currently selected.
  const available = (name, value) => product.variants.some((v) => v.inStock && v.options[name] === value && Object.entries(selection).every(([k, sv]) => k === name || v.options[k] === sv))

  const choose = (name, value) => {
    const wanted = { ...selection, [name]: value }

    if (product.variants.some((v) => v.inStock && matches(v, wanted))) {
      setSelection(wanted)

      return
    }

    const fallback = product.variants.find((v) => v.inStock && v.options[name] === value)

    setSelection(fallback ? { ...fallback.options } : wanted)
  }

  const add = () => {
    if (!variant?.inStock) return

    const { capped } = cart.add(product.id, variant.id, qty)

    push(capped ? `You can buy up to 10 of ${product.name}` : `${product.name} added to your cart`, capped ? 'info' : 'success')
  }

  const setQtyFromInput = (raw) => {
    const n = Math.floor(Number(raw))

    setQty(Number.isFinite(n) ? Math.max(1, Math.min(maxQty, n)) : 1)
  }

  return (
    <div className="buy-box" data-test="product-buy-box">
      <div className="price-row">
        <Price value={variant?.price ?? product.price} test="product-price" className="price price-large" />
        <span className={`stock stock-${stockState}`} data-test="product-stock" data-state={stockState}>{stockText}</span>
      </div>
      <p className="sku muted">SKU <span data-test="product-sku">{variant?.sku ?? '—'}</span></p>

      {product.options.map((opt) => {
        const id = `product-option-${slugifyOption(opt.name)}`

        return (
          <div className="field" key={opt.name}>
            <label htmlFor={id}>{opt.name}</label>
            <select id={id} data-test={id} value={selection[opt.name] ?? ''} onChange={(e) => choose(opt.name, e.target.value)}>
              {opt.values.map((value) => {
                const ok = available(opt.name, value)

                return <option key={value} value={value} disabled={!ok}>{ok ? value : `${value} (out of stock)`}</option>
              })}
            </select>
          </div>
        )
      })}

      <div className="field">
        <label htmlFor="product-qty">Quantity</label>
        <div className="stepper">
          <button type="button" data-test="product-qty-decrease" aria-label="Decrease quantity" disabled={qty <= 1} onClick={() => setQty((q) => Math.max(1, q - 1))}>−</button>
          <input id="product-qty" type="number" min="1" max={maxQty} value={qty} onChange={(e) => setQtyFromInput(e.target.value)} data-test="product-qty" inputMode="numeric" />
          <button type="button" data-test="product-qty-increase" aria-label="Increase quantity" disabled={qty >= maxQty} onClick={() => setQty((q) => Math.min(maxQty, q + 1))}>+</button>
        </div>
      </div>

      <button type="button" className="btn btn-large btn-block" data-test="product-add-to-cart" disabled={!variant?.inStock} onClick={add}>
        {variant?.inStock ? 'Add to cart' : 'Out of stock'}
      </button>
    </div>
  )
}

const REVIEW_SORTS = [
  ['newest', 'Newest'],
  ['oldest', 'Oldest'],
  ['highest', 'Highest rated'],
  ['lowest', 'Lowest rated'],
]

function ReviewForm ({ productId, onCreated }) {
  const { user } = useAuth()
  const location = useLocation()
  const { push } = useToasts()
  const empty = { rating: '', title: '', body: '' }
  const [form, setForm] = useState(empty)
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState(null)
  const [submitting, setSubmitting] = useState(false)

  if (!user) {
    return (
      <div className="review-login" data-test="review-login-prompt">
        <p><Link to={`/login?next=${encodeURIComponent(location.pathname)}`} data-test="review-login-link">Sign in</Link> to write a review.</p>
      </div>
    )
  }

  const submit = async (e) => {
    e.preventDefault()

    const next = {}

    if (!form.rating) next.rating = 'Choose a rating from 1 to 5 stars'
    if (form.title.trim().length < 3) next.title = 'Give your review a title'
    if (form.body.trim().length < 20) next.body = 'Tell us a bit more (at least 20 characters)'

    setErrors(next)
    setFormError(null)

    if (Object.keys(next).length) return

    setSubmitting(true)

    try {
      const result = await api(`/api/products/${productId}/reviews`, { method: 'POST', body: { rating: Number(form.rating), title: form.title.trim(), body: form.body.trim() } })

      setForm(empty)
      push('Thanks! Your review has been published.')
      onCreated(result)
    } catch (err) {
      if (err.status === 422) setErrors(err.fields)
      else setFormError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form className="review-form" data-test="review-form" onSubmit={submit} noValidate>
      <h3>Write a review</h3>
      {formError && <p className="alert alert-error" role="alert" data-test="review-form-error">{formError}</p>}
      <fieldset className="rating-input" aria-describedby={errors.rating ? 'review-rating-error' : undefined}>
        <legend>Your rating</legend>
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} className="rating-option">
            <input type="radio" name="review-rating" value={n} checked={form.rating === String(n)} onChange={(e) => setForm((f) => ({ ...f, rating: e.target.value }))} data-test="review-form-rating" data-id={n} />
            {n} {n === 1 ? 'star' : 'stars'}
          </label>
        ))}
        {errors.rating && <p className="field-error" id="review-rating-error" role="alert" data-test="review-form-error-rating">{errors.rating}</p>}
      </fieldset>
      <Field id="review-title" label="Title" error={errors.title} errorTest="review-form-error-title">
        <input type="text" maxLength={80} value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} {...fieldProps('review-title', 'review-form-title', errors.title)} />
      </Field>
      <Field id="review-body" label="Review" error={errors.body} errorTest="review-form-error-body" hint="At least 20 characters">
        <textarea rows={4} value={form.body} onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))} {...fieldProps('review-body', 'review-form-body', errors.body)} />
      </Field>
      <button type="submit" className="btn" data-test="review-form-submit" disabled={submitting}>{submitting ? 'Publishing…' : 'Publish review'}</button>
    </form>
  )
}

function Reviews ({ product, onStats }) {
  const [sort, setSort] = useState('newest')
  const [page, setPage] = useState(1)
  const reviews = useLoad(`/api/products/${product.id}/reviews?sort=${sort}&page=${page}`)
  const data = reviews.data

  useEffect(() => {
    setSort('newest')
    setPage(1)
  }, [product.id])

  const onCreated = (result) => {
    onStats({ rating: result.rating, reviewCount: result.reviewCount, histogram: result.histogram })

    if (sort === 'newest' && page === 1) {
      reviews.reload()
    } else {
      setSort('newest')
      setPage(1)
    }
  }

  const histogram = data?.histogram ?? product.histogram
  const total = data?.total ?? product.reviewCount
  const max = Math.max(1, ...Object.values(histogram))

  return (
    <section className="section reviews" data-test="reviews" aria-labelledby="reviews-title">
      <h2 id="reviews-title">Reviews</h2>
      <div className="reviews-layout">
        <div className="reviews-summary">
          <p className="reviews-average"><span data-test="reviews-average">{product.rating == null ? '—' : product.rating.toFixed(1)}</span> out of 5</p>
          <p className="muted" data-test="reviews-total">{plural(total, 'review')}</p>
          <ul className="histogram" data-test="reviews-histogram">
            {[5, 4, 3, 2, 1].map((n) => (
              <li key={n} data-test="reviews-histogram-row" data-id={n}>
                <span>{n} star</span>
                <span className="bar" aria-hidden="true"><span style={{ width: `${(histogram[n] / max) * 100}%` }} /></span>
                <span data-test="reviews-histogram-count">{histogram[n]}</span>
              </li>
            ))}
          </ul>
          <ReviewForm productId={product.id} onCreated={onCreated} />
        </div>
        <div className="reviews-list">
          {total > 0 && (
            <div className="results-controls">
              <label htmlFor="reviews-sort">Sort reviews</label>
              <select id="reviews-sort" data-test="reviews-sort" value={sort} onChange={(e) => { setSort(e.target.value); setPage(1) }}>
                {REVIEW_SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
          )}
          {reviews.status === 'loading' && !data && <Spinner label="Loading reviews" test="reviews-loading" />}
          {reviews.status === 'error' && <ErrorState test="reviews-error" retryTest="reviews-retry" message="Reviews are unavailable right now." onRetry={reviews.reload} />}
          {data && data.total === 0 && <p className="state" data-test="reviews-empty">No reviews yet. Be the first to share your experience.</p>}
          {data && data.total > 0 && (
            <>
              <ol className="review-items" data-test="reviews-list" aria-busy={reviews.status === 'loading'}>
                {data.items.map((r) => (
                  <li key={r.id} className="review" data-test="review-item" data-id={r.id}>
                    <div className="review-head">
                      <Stars rating={r.rating} count={1} test="review-rating" compact />
                      <strong data-test="review-title">{r.title}</strong>
                    </div>
                    <p className="muted">
                      <span data-test="review-author">{r.author}</span> · <time dateTime={r.createdAt} data-test="review-date">{formatDate(r.createdAt)}</time>
                      {r.verified && <span className="tag" data-test="review-verified">Verified buyer</span>}
                    </p>
                    <p data-test="review-body">{r.body}</p>
                  </li>
                ))}
              </ol>
              <nav className="pagination" aria-label="Review pages" data-test="reviews-pagination">
                <button type="button" className="btn btn-ghost btn-small" data-test="reviews-prev" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>Previous</button>
                <span data-test="reviews-page-status">Page {data.page} of {data.totalPages}</span>
                <button type="button" className="btn btn-ghost btn-small" data-test="reviews-next" disabled={data.page >= data.totalPages} onClick={() => setPage(data.page + 1)}>Next</button>
              </nav>
            </>
          )}
        </div>
      </div>
    </section>
  )
}

function RecentlyViewed ({ ids }) {
  const others = ids.slice(1)
  const result = useLoad(others.length ? `/api/products?ids=${others.join(',')}&pageSize=${MAX_RECENT}` : null)

  if (!others.length || result.status !== 'ready') return null

  return (
    <section className="section" data-test="recently-viewed" aria-labelledby="recent-title">
      <h2 id="recent-title">Recently viewed</h2>
      <ul className="recent-list">
        {result.data.items.map((p) => (
          <li key={p.id} data-test="recently-viewed-item" data-id={p.id}>
            <Link to={`/products/${p.id}`}>
              <img src={p.image} alt="" width="160" height="160" loading="lazy" />
              <span>{p.name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function ProductDetail () {
  const { id } = useParams()
  const productId = Number(id)
  const result = useLoad(Number.isInteger(productId) && productId > 0 ? `/api/products/${productId}` : null)
  const [stats, setStats] = useState(null)
  const [recent, setRecent] = useState([])
  const product = useMemo(() => (result.status === 'ready' && result.data.id === productId ? { ...result.data, ...(stats ?? {}) } : null), [result, stats, productId])

  useTitle(product?.name ?? (result.status === 'error' ? 'Product not found' : 'Loading product'))

  useEffect(() => {
    setStats(null)
  }, [productId])

  useEffect(() => {
    if (product) setRecent(rememberViewed(product.id))
  }, [product?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!Number.isInteger(productId) || productId <= 0 || result.error?.status === 404) {
    return (
      <section className="page narrow state" data-test="product-not-found">
        <h1>Product not found</h1>
        <p>This product may have been discontinued.</p>
        <Link to="/products" className="btn" data-test="product-not-found-back">Browse all gear</Link>
      </section>
    )
  }

  if (result.status === 'error') return <div className="page"><ErrorState test="product-error" retryTest="product-retry" message="We couldn't load this product." onRetry={result.reload} /></div>
  if (!product) return <div className="page page-loading" data-test="product-loading"><Spinner label="Loading product" /></div>

  return (
    <div className="page product" data-test="product-page" data-id={product.id}>
      <nav className="breadcrumbs" aria-label="Breadcrumb" data-test="breadcrumbs">
        <ol>
          <li><Link to="/" data-test="breadcrumb-home">Home</Link></li>
          <li><Link to="/products" data-test="breadcrumb-products">Shop</Link></li>
          <li><Link to={`/products?category=${encodeURIComponent(product.category)}`} data-test="breadcrumb-category">{product.category}</Link></li>
          <li aria-current="page" data-test="breadcrumb-current">{product.name}</li>
        </ol>
      </nav>
      <div className="product-layout">
        <Gallery product={product} />
        <div className="product-info">
          <p className="eyebrow" data-test="product-category">{product.category}</p>
          <h1 data-test="product-title">{product.name}</h1>
          <a href="#reviews-title" className="rating-link" data-test="product-rating-link"><Stars rating={product.rating} count={product.reviewCount} test="product-rating" /></a>
          <p className="product-description" data-test="product-description">{product.description}</p>
          <BuyBox product={product} />
        </div>
      </div>
      <Reviews product={product} onStats={setStats} />
      <RecentlyViewed ids={recent} />
    </div>
  )
}
