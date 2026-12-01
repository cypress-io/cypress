import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ErrorState, Field, Price, Spinner, fieldProps } from '../../components/ui.jsx'
import { api } from '../../lib/api.js'
import { formatNumber } from '../../lib/format.js'
import { useLoad, useTitle } from '../../lib/hooks.js'
import { useToasts } from '../../state/toasts.jsx'
import { CATEGORIES, SEARCH_DEBOUNCE_MS } from '../Catalog.jsx'

const EMPTY = { name: '', category: '', price: '', stock: '', description: '' }

function CreateProductForm ({ onCreated }) {
  const { push } = useToasts()
  const [form, setForm] = useState(EMPTY)
  const [errors, setErrors] = useState({})
  const [saving, setSaving] = useState(false)

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))

  const submit = async (e) => {
    e.preventDefault()

    const next = {}

    if (form.name.trim().length < 3) next.name = 'Enter a product name (at least 3 characters)'
    if (!form.category) next.category = 'Choose a category'
    if (form.price === '' || !(Number(form.price) >= 0.01 && Number(form.price) <= 9999.99)) next.price = 'Enter a price between 0.01 and 9999.99'
    if (form.stock === '' || !Number.isInteger(Number(form.stock)) || Number(form.stock) < 0) next.stock = 'Enter a whole number of units'

    setErrors(next)

    if (Object.keys(next).length) return

    setSaving(true)

    try {
      const product = await api('/api/admin/products', { method: 'POST', body: { name: form.name.trim(), category: form.category, price: Number(form.price), stock: Number(form.stock), description: form.description.trim() } })

      setForm(EMPTY)
      push(`Created “${product.name}”`)
      onCreated(product)
    } catch (err) {
      if (err.status === 422) setErrors(err.fields)
      else push(err.message, 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="card-section" onSubmit={submit} noValidate data-test="admin-product-form">
      <h2>Add a product</h2>
      <div className="form-grid">
        <Field id="admin-product-name" label="Name" error={errors.name} errorTest="admin-product-error-name">
          <input type="text" value={form.name} onChange={set('name')} {...fieldProps('admin-product-name', 'admin-product-name', errors.name)} />
        </Field>
        <Field id="admin-product-category" label="Category" error={errors.category} errorTest="admin-product-error-category">
          <select value={form.category} onChange={set('category')} {...fieldProps('admin-product-category', 'admin-product-category', errors.category)}>
            <option value="">Choose a category</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
        <Field id="admin-product-price" label="Price (USD)" error={errors.price} errorTest="admin-product-error-price">
          <input type="number" min="0.01" step="0.01" value={form.price} onChange={set('price')} {...fieldProps('admin-product-price', 'admin-product-price', errors.price)} />
        </Field>
        <Field id="admin-product-stock" label="Units in stock" error={errors.stock} errorTest="admin-product-error-stock">
          <input type="number" min="0" step="1" value={form.stock} onChange={set('stock')} {...fieldProps('admin-product-stock', 'admin-product-stock', errors.stock)} />
        </Field>
      </div>
      <Field id="admin-product-description" label="Description (optional)">
        <textarea rows={2} value={form.description} onChange={set('description')} {...fieldProps('admin-product-description', 'admin-product-description')} />
      </Field>
      <div className="form-actions">
        <button type="submit" className="btn" data-test="admin-product-submit" disabled={saving}>{saving ? 'Saving…' : 'Create product'}</button>
      </div>
    </form>
  )
}

function PriceCell ({ product, onSaved }) {
  const { push } = useToasts()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(String(product.price))
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  const save = async () => {
    const n = Number(value)

    if (value === '' || !(n >= 0.01 && n <= 9999.99)) {
      setError('Enter a price between 0.01 and 9999.99')

      return
    }

    setSaving(true)

    try {
      const updated = await api(`/api/admin/products/${product.id}`, { method: 'PATCH', body: { price: n } })

      setEditing(false)
      setError(null)
      push(`Updated the price of ${updated.name}`)
      onSaved(updated)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  if (!editing) {
    return (
      <>
        <Price value={product.price} test="admin-products-price" />{' '}
        <button type="button" className="link-btn small" data-test="admin-products-edit-price" onClick={() => { setValue(String(product.price)); setEditing(true) }}>Edit</button>
      </>
    )
  }

  return (
    <span className="inline-edit">
      <label className="visually-hidden" htmlFor={`price-${product.id}`}>New price for {product.name}</label>
      <input
        id={`price-${product.id}`}
        type="number"
        step="0.01"
        min="0.01"
        value={value}
        autoFocus
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); save() }
          if (e.key === 'Escape') setEditing(false)
        }}
        data-test="admin-products-price-input"
        aria-invalid={error ? 'true' : undefined}
      />
      <button type="button" className="btn btn-small" data-test="admin-products-price-save" disabled={saving} onClick={save}>Save</button>
      <button type="button" className="btn btn-small btn-ghost" data-test="admin-products-price-cancel" onClick={() => { setEditing(false); setError(null) }}>Cancel</button>
      {error && <span className="field-error" role="alert" data-test="admin-products-price-error">{error}</span>}
    </span>
  )
}

export function AdminProducts () {
  useTitle('Products · Back office')

  const [params, setParams] = useSearchParams()
  const page = Math.max(1, Number(params.get('page')) || 1)
  const q = params.get('q') ?? ''
  const [search, setSearch] = useState(q)
  const [confirming, setConfirming] = useState(null)
  const { push } = useToasts()
  const list = useLoad(`/api/admin/products?page=${page}&pageSize=50${q ? `&q=${encodeURIComponent(q)}` : ''}`)
  const data = list.data

  useEffect(() => setSearch(q), [q])

  useEffect(() => {
    if (search === q) return undefined

    const id = setTimeout(() => setParams(search.trim() ? { q: search } : {}), SEARCH_DEBOUNCE_MS)

    return () => clearTimeout(id)
  }, [search]) // eslint-disable-line react-hooks/exhaustive-deps

  const goTo = (n) => setParams({ ...(q ? { q } : {}), ...(n > 1 ? { page: String(n) } : {}) })

  const replaceRow = (updated) => list.setData({ ...data, items: data.items.map((p) => (p.id === updated.id ? updated : p)) })

  const remove = async (product) => {
    try {
      await api(`/api/admin/products/${product.id}`, { method: 'DELETE' })
      setConfirming(null)
      push(`Deleted “${product.name}”`, 'info')
      list.reload()
    } catch (err) {
      setConfirming(null)
      push(err.message, 'error')
    }
  }

  const onCreated = () => {
    if (page === 1 && !q) list.reload()
    else setParams({})
  }

  return (
    <div className="stack" data-test="admin-products">
      <h1>Products</h1>
      <CreateProductForm onCreated={onCreated} />
      <section className="card-section">
        <div className="toolbar">
          <div className="field">
            <label htmlFor="admin-products-search">Search</label>
            <input id="admin-products-search" type="search" placeholder="Name or product ID" value={search} onChange={(e) => setSearch(e.target.value)} data-test="admin-products-search" />
          </div>
          {data && <p className="muted" data-test="admin-products-count">{formatNumber(data.total)} products</p>}
        </div>
        {list.status === 'error' && <ErrorState test="admin-products-error" retryTest="admin-products-retry" onRetry={list.reload} />}
        {!data && list.status !== 'error' && <Spinner label="Loading products" test="admin-products-loading" />}
        {data && (
          <>
            <div className="table-wrap">
              <table className="table table-dense" data-test="admin-products-table" aria-busy={list.status === 'loading'}>
                <thead><tr><th scope="col">ID</th><th scope="col">Name</th><th scope="col">Category</th><th scope="col">Price</th><th scope="col" className="num">Stock</th><th scope="col"><span className="visually-hidden">Actions</span></th></tr></thead>
                <tbody>
                  {data.items.map((p) => (
                    <tr key={p.id} data-test="admin-products-row" data-id={p.id}>
                      <td data-test="admin-products-id">{p.id}</td>
                      <td data-test="admin-products-name">{p.name}</td>
                      <td data-test="admin-products-category">{p.category}</td>
                      <td><PriceCell key={`${p.id}-${p.price}`} product={p} onSaved={replaceRow} /></td>
                      <td className="num" data-test="admin-products-stock">{p.stock}</td>
                      <td>
                        {confirming === p.id
                          ? (
                            <span className="confirm">
                              <button type="button" className="btn btn-small btn-danger" data-test="admin-products-delete-confirm" onClick={() => remove(p)}>Delete</button>
                              <button type="button" className="btn btn-small btn-ghost" data-test="admin-products-delete-cancel" onClick={() => setConfirming(null)}>Cancel</button>
                            </span>
                            )
                          : <button type="button" className="link-btn danger" data-test="admin-products-delete" onClick={() => setConfirming(p.id)}>Delete</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.total === 0 && <p className="state" data-test="admin-products-empty">No products match “{q}”.</p>}
            <nav className="pagination" aria-label="Product pages">
              <button type="button" className="btn btn-ghost btn-small" data-test="admin-products-prev" disabled={data.page <= 1} onClick={() => goTo(data.page - 1)}>Previous</button>
              <span data-test="admin-products-page-status">Page {data.page} of {data.totalPages}</span>
              <button type="button" className="btn btn-ghost btn-small" data-test="admin-products-next" disabled={data.page >= data.totalPages} onClick={() => goTo(data.page + 1)}>Next</button>
            </nav>
          </>
        )}
      </section>
    </div>
  )
}
