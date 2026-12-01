import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ProductCard } from '../components/ProductCard.jsx'
import { ErrorState, ProductCardSkeleton } from '../components/ui.jsx'
import { formatNumber } from '../lib/format.js'
import { useLoad, useTitle } from '../lib/hooks.js'

export const SEARCH_DEBOUNCE_MS = 300
export const CATEGORIES = ['Jackets', 'Footwear', 'Packs', 'Tents', 'Sleeping', 'Climbing', 'Accessories', 'Kitchen']
export const SORT_OPTIONS = [
  ['relevance', 'Best match'],
  ['price-asc', 'Price: low to high'],
  ['price-desc', 'Price: high to low'],
  ['rating', 'Top rated'],
  ['newest', 'Newest'],
]
const PAGE_SIZES = [24, 48, 96]

// Defaults are left out of the URL: no `sort` for relevance, no `page` for 1,
// no `pageSize` for 24.
function readFilters (params) {
  const pageSize = Number(params.get('pageSize'))
  const sort = params.get('sort')

  return {
    q: params.get('q') ?? '',
    categories: params.getAll('category').filter((c) => CATEGORIES.includes(c)),
    minPrice: params.get('minPrice') ?? '',
    maxPrice: params.get('maxPrice') ?? '',
    sort: SORT_OPTIONS.some(([v]) => v === sort) ? sort : 'relevance',
    page: Math.max(1, Math.floor(Number(params.get('page')) || 1)),
    pageSize: PAGE_SIZES.includes(pageSize) ? pageSize : 24,
  }
}

function toParams (f) {
  const p = new URLSearchParams()

  if (f.q.trim()) p.set('q', f.q)
  for (const c of f.categories) p.append('category', c)
  if (f.minPrice !== '') p.set('minPrice', f.minPrice)
  if (f.maxPrice !== '') p.set('maxPrice', f.maxPrice)
  if (f.sort !== 'relevance') p.set('sort', f.sort)
  if (f.page > 1) p.set('page', String(f.page))
  if (f.pageSize !== 24) p.set('pageSize', String(f.pageSize))

  return p
}

function pageWindow (page, total) {
  const pages = new Set([1, total, page - 1, page, page + 1])

  return [...pages].filter((n) => n >= 1 && n <= total).sort((a, b) => a - b)
}

function priceError (min, max) {
  if (min !== '' && (Number.isNaN(Number(min)) || Number(min) < 0)) return 'Enter a valid minimum price'
  if (max !== '' && (Number.isNaN(Number(max)) || Number(max) < 0)) return 'Enter a valid maximum price'
  if (min !== '' && max !== '' && Number(min) > Number(max)) return 'Min price can\'t be more than max price'

  return null
}

export function Catalog () {
  useTitle('Shop all gear')

  const [params, setParams] = useSearchParams()
  const filters = useMemo(() => readFilters(params), [params])
  const [qInput, setQInput] = useState(filters.q)
  const [price, setPrice] = useState({ min: filters.minPrice, max: filters.maxPrice })
  // Location updates render in a transition (v7_startTransition), so a checkbox
  // bound straight to the URL would snap back to its old state after each click
  // until that transition commits. Local state updates with the click itself.
  const [checkedCategories, setCheckedCategories] = useState(filters.categories)
  const categoriesKey = filters.categories.join('|')

  // The URL can change from outside the form (header search, back button).
  useEffect(() => setQInput(filters.q), [filters.q])
  useEffect(() => setPrice({ min: filters.minPrice, max: filters.maxPrice }), [filters.minPrice, filters.maxPrice])
  useEffect(() => setCheckedCategories(filters.categories), [categoriesKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const latest = useRef(filters)
  latest.current = filters

  // Debounced updates fire after a delay, so they read the newest filters.
  const apply = (patch) => setParams(toParams({ ...latest.current, page: 1, ...patch }))

  useEffect(() => {
    if (qInput === filters.q) return undefined

    const id = setTimeout(() => apply({ q: qInput }), SEARCH_DEBOUNCE_MS)

    return () => clearTimeout(id)
  }, [qInput]) // eslint-disable-line react-hooks/exhaustive-deps

  const priceProblem = priceError(price.min, price.max)

  useEffect(() => {
    if ((price.min === filters.minPrice && price.max === filters.maxPrice) || priceProblem) return undefined

    const id = setTimeout(() => apply({ minPrice: price.min, maxPrice: price.max }), SEARCH_DEBOUNCE_MS)

    return () => clearTimeout(id)
  }, [price.min, price.max]) // eslint-disable-line react-hooks/exhaustive-deps

  const apiParams = new URLSearchParams(toParams(filters))

  apiParams.set('page', String(filters.page))
  apiParams.set('pageSize', String(filters.pageSize))

  const result = useLoad(`/api/products?${apiParams}`)
  const data = result.status === 'ready' ? result.data : null
  const hasFilters = Boolean(filters.q.trim() || filters.categories.length || filters.minPrice || filters.maxPrice)

  const toggleCategory = (name, checked) => {
    const next = checked ? [...checkedCategories.filter((c) => c !== name), name] : checkedCategories.filter((c) => c !== name)

    setCheckedCategories(next)
    apply({ categories: next })
  }

  const clearAll = () => {
    setQInput('')
    setPrice({ min: '', max: '' })
    setCheckedCategories([])
    setParams(toParams({ ...readFilters(new URLSearchParams()), sort: filters.sort, pageSize: filters.pageSize }))
  }

  const goTo = (page) => {
    setParams(toParams({ ...filters, page }))
    window.scrollTo(0, 0)
  }

  const facets = data?.facets

  return (
    <div className="page catalog" data-test="catalog">
      <div className="page-head">
        <h1>{filters.q.trim() ? <>Results for “<span data-test="catalog-query">{filters.q.trim()}</span>”</> : 'Shop all gear'}</h1>
      </div>
      <div className="catalog-layout">
        <aside className="filters" data-test="catalog-filters" aria-label="Filters">
          <div className="field">
            <label htmlFor="catalog-search">Search</label>
            <input id="catalog-search" type="search" placeholder="Search products" value={qInput} onChange={(e) => setQInput(e.target.value)} data-test="catalog-search" autoComplete="off" />
          </div>

          <fieldset className="filter-group" data-test="catalog-categories">
            <legend>Category</legend>
            {CATEGORIES.map((name) => (
              <label key={name} className="checkbox">
                <input type="checkbox" checked={checkedCategories.includes(name)} onChange={(e) => toggleCategory(name, e.target.checked)} data-test="catalog-category" data-id={name} value={name} />
                <span>{name}</span>
                {facets && <span className="facet-count" data-test="catalog-category-count" data-id={name}>{facets[name]}</span>}
              </label>
            ))}
          </fieldset>

          <fieldset className="filter-group">
            <legend>Price (USD)</legend>
            <div className="price-inputs">
              <div className="field">
                <label htmlFor="catalog-min-price">Min</label>
                <input id="catalog-min-price" type="number" inputMode="decimal" min="0" step="1" placeholder="0" value={price.min} onChange={(e) => setPrice((p) => ({ ...p, min: e.target.value }))} data-test="catalog-min-price" aria-invalid={priceProblem ? 'true' : undefined} aria-describedby={priceProblem ? 'catalog-price-error' : undefined} />
              </div>
              <div className="field">
                <label htmlFor="catalog-max-price">Max</label>
                <input id="catalog-max-price" type="number" inputMode="decimal" min="0" step="1" placeholder="500" value={price.max} onChange={(e) => setPrice((p) => ({ ...p, max: e.target.value }))} data-test="catalog-max-price" aria-invalid={priceProblem ? 'true' : undefined} aria-describedby={priceProblem ? 'catalog-price-error' : undefined} />
              </div>
            </div>
            {priceProblem && <p className="field-error" id="catalog-price-error" data-test="catalog-price-error" role="alert">{priceProblem}</p>}
          </fieldset>

          {hasFilters && <button type="button" className="link-btn" data-test="catalog-clear-filters" onClick={clearAll}>Clear all filters</button>}
        </aside>

        <section className="results" aria-live="polite" aria-busy={result.status === 'loading'}>
          <div className="results-bar">
            <p className="muted" data-test="catalog-result-count">
              {data && data.total > 0 && `Showing ${formatNumber((data.page - 1) * data.pageSize + 1)}–${formatNumber(Math.min(data.total, data.page * data.pageSize))} of ${formatNumber(data.total)} products`}
            </p>
            <div className="results-controls">
              <label htmlFor="catalog-sort">Sort by</label>
              <select id="catalog-sort" value={filters.sort} onChange={(e) => apply({ sort: e.target.value })} data-test="catalog-sort">
                {SORT_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
              <label htmlFor="catalog-page-size">Per page</label>
              <select id="catalog-page-size" value={filters.pageSize} onChange={(e) => apply({ pageSize: Number(e.target.value) })} data-test="catalog-page-size">
                {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
          </div>

          {result.status === 'loading' && (
            <div className="grid" data-test="catalog-skeleton">
              {Array.from({ length: 12 }, (_, i) => <ProductCardSkeleton key={i} />)}
            </div>
          )}

          {result.status === 'error' && <ErrorState test="catalog-error" retryTest="catalog-retry" message="We couldn't load products. Check your connection and try again." onRetry={result.reload} />}

          {data && data.total === 0 && (
            <div className="state" data-test="catalog-empty">
              <h2>No products match your filters</h2>
              <p className="muted">Try a different search or remove a filter.</p>
              <button type="button" className="btn" data-test="catalog-empty-clear" onClick={clearAll}>Clear all filters</button>
            </div>
          )}

          {data && data.total > 0 && (
            <>
              <div className="grid" data-test="catalog-grid">
                {data.items.map((p) => <ProductCard key={p.id} product={p} />)}
              </div>
              <nav className="pagination" aria-label="Pagination" data-test="catalog-pagination">
                <button type="button" className="btn btn-ghost btn-small" data-test="catalog-page-prev" disabled={data.page <= 1} onClick={() => goTo(data.page - 1)}>Previous</button>
                <ol>
                  {pageWindow(data.page, data.totalPages).map((n, i, arr) => (
                    <li key={n}>
                      {i > 0 && n - arr[i - 1] > 1 && <span className="ellipsis" aria-hidden="true">…</span>}
                      <button type="button" className="page-btn" data-test="catalog-page" data-id={n} aria-current={n === data.page ? 'page' : undefined} onClick={() => goTo(n)}>{n}</button>
                    </li>
                  ))}
                </ol>
                <button type="button" className="btn btn-ghost btn-small" data-test="catalog-page-next" disabled={data.page >= data.totalPages} onClick={() => goTo(data.page + 1)}>Next</button>
                <span className="muted" data-test="catalog-page-status">Page {data.page} of {data.totalPages}</span>
              </nav>
            </>
          )}
        </section>
      </div>
    </div>
  )
}
