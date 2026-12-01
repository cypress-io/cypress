import { useRef, useState } from 'react'
import { ErrorState, Spinner } from '../../components/ui.jsx'
import { api } from '../../lib/api.js'
import { plural } from '../../lib/format.js'
import { useLoad, useTitle } from '../../lib/hooks.js'
import { useToasts } from '../../state/toasts.jsx'

export function Addresses () {
  useTitle('Addresses')

  const list = useLoad('/api/me/addresses')
  const { push } = useToasts()
  const [confirming, setConfirming] = useState(null)
  const [importResult, setImportResult] = useState(null)
  const [importing, setImporting] = useState(false)
  const fileRef = useRef(null)
  const items = list.data?.items ?? []

  const remove = async (a) => {
    try {
      await api(`/api/me/addresses/${a.id}`, { method: 'DELETE' })
      setConfirming(null)
      push(`Deleted “${a.label}”`, 'info')
      list.reload()
    } catch (err) {
      push(err.message, 'error')
    }
  }

  const makeDefault = async (a) => {
    try {
      const data = await api(`/api/me/addresses/${a.id}/default`, { method: 'POST' })

      list.setData(data)
      push(`“${a.label}” is now your default address`)
    } catch (err) {
      push(err.message, 'error')
    }
  }

  const importCsv = async (file) => {
    if (!file) return

    setImporting(true)
    setImportResult(null)

    try {
      const text = await file.text()
      const result = await api('/api/me/addresses/import', { method: 'POST', body: text, headers: { 'Content-Type': 'text/csv' } })

      setImportResult(result)
      list.setData({ items: result.items })
    } catch (err) {
      setImportResult({ imported: 0, errors: err.body?.errors ?? [], message: err.message })
    } finally {
      setImporting(false)

      if (fileRef.current) fileRef.current.value = ''
    }
  }

  return (
    <div className="stack" data-test="addresses-page">
      <section className="card-section">
        <h2>Saved addresses</h2>
        {list.status === 'loading' && !list.data && <Spinner label="Loading addresses" test="addresses-loading" />}
        {list.status === 'error' && <ErrorState test="addresses-error" retryTest="addresses-retry" onRetry={list.reload} />}
        {list.data && items.length === 0 && <p className="state" data-test="addresses-empty">You haven't saved any addresses yet. Import a CSV or save one at checkout.</p>}
        <ul className="address-list" data-test="addresses-list">
          {items.map((a) => (
            <li key={a.id} className="address-card" data-test="address-card" data-id={a.id} data-default={String(a.isDefault)}>
              <div>
                <p><strong data-test="address-label">{a.label}</strong> {a.isDefault && <span className="tag" data-test="address-default-badge">Default</span>}</p>
                <address data-test="address-text">{a.name}<br />{a.line1}{a.line2 ? `, ${a.line2}` : ''}<br />{a.city}, {a.state} {a.zip} · {a.country}</address>
              </div>
              <div className="address-actions">
                {!a.isDefault && <button type="button" className="link-btn" data-test="address-set-default" onClick={() => makeDefault(a)}>Set as default</button>}
                {confirming === a.id
                  ? (
                    <span className="confirm" role="group" aria-label={`Confirm deleting ${a.label}`}>
                      Delete this address?
                      <button type="button" className="btn btn-small btn-danger" data-test="address-delete-confirm" onClick={() => remove(a)}>Delete</button>
                      <button type="button" className="btn btn-small btn-ghost" data-test="address-delete-cancel" onClick={() => setConfirming(null)}>Cancel</button>
                    </span>
                    )
                  : <button type="button" className="link-btn danger" data-test="address-delete" onClick={() => setConfirming(a.id)}>Delete</button>}
              </div>
            </li>
          ))}
        </ul>
      </section>
      <section className="card-section" data-test="addresses-import">
        <h2>Import from CSV</h2>
        <p className="muted">Columns: <code>label,name,line1,line2,city,state,zip,country,phone</code>. The first row must be the header.</p>
        <label htmlFor="addresses-import-input">CSV file</label>
        <input id="addresses-import-input" ref={fileRef} type="file" accept=".csv,text/csv" onChange={(e) => importCsv(e.target.files?.[0])} data-test="addresses-import-input" />
        {importing && <p data-test="addresses-import-loading">Importing…</p>}
        {importResult && (
          <div className={`alert ${importResult.errors.length ? 'alert-warning' : 'alert-success'}`} role="status" data-test="addresses-import-result" data-imported={importResult.imported} data-errors={importResult.errors.length}>
            <p data-test="addresses-import-summary">{importResult.message ?? `Imported ${plural(importResult.imported, 'address', 'addresses')}`}{importResult.errors.length ? `, ${plural(importResult.errors.length, 'row')} skipped` : ''}</p>
            {importResult.errors.length > 0 && (
              <ul data-test="addresses-import-errors">
                {importResult.errors.map((e) => <li key={e.line} data-test="addresses-import-error" data-id={e.line}>Line {e.line}: {e.message}</li>)}
              </ul>
            )}
          </div>
        )}
      </section>
    </div>
  )
}
