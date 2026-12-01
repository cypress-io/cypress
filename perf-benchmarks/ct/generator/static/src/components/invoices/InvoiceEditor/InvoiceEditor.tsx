import { useMemo, useState } from 'react'
import { addDays } from 'date-fns'
import { formatCurrency, formatDay } from '../../../utils/format'
import * as styles from './InvoiceEditor.module.css'

export interface InvoiceLine {
  id: string
  description: string
  quantity: string
  unitPrice: string
}

const TAX_RATES = [
  { value: '0', label: 'No tax' },
  { value: '0.0825', label: 'Sales tax (8.25%)' },
  { value: '0.2', label: 'VAT (20%)' },
]

const TERMS = [15, 30, 60]

const ISSUED_ON = new Date(2026, 10, 1)

const startingLines: InvoiceLine[] = [
  { id: 'line-1', description: 'Trail map design', quantity: '2', unitPrice: '450' },
  { id: 'line-2', description: 'Field guide printing', quantity: '150', unitPrice: '3.20' },
]

function toNumber (value: string): number {
  const parsed = Number.parseFloat(value)

  return Number.isFinite(parsed) ? parsed : 0
}

function lineTotal (line: InvoiceLine): number {
  return Math.round(toNumber(line.quantity) * toNumber(line.unitPrice) * 100) / 100
}

interface InvoiceEditorProps {
  invoiceNumber?: string
  customer?: string
}

export function InvoiceEditor ({ invoiceNumber = 'INV-2207', customer = 'Cedar Ridge Outfitters' }: InvoiceEditorProps) {
  const [lines, setLines] = useState<InvoiceLine[]>(startingLines)
  const [taxRate, setTaxRate] = useState('0.0825')
  const [termDays, setTermDays] = useState(30)
  const [nextId, setNextId] = useState(3)

  const totals = useMemo(() => {
    const subtotal = lines.reduce((sum, line) => sum + lineTotal(line), 0)
    const tax = Math.round(subtotal * Number(taxRate) * 100) / 100

    return { subtotal, tax, total: subtotal + tax }
  }, [lines, taxRate])

  const updateLine = (id: string, patch: Partial<InvoiceLine>) => {
    setLines((current) => current.map((line) => (line.id === id ? { ...line, ...patch } : line)))
  }

  const addLine = () => {
    setLines((current) => [...current, { id: `line-${nextId}`, description: '', quantity: '1', unitPrice: '' }])
    setNextId((id) => id + 1)
  }

  const removeLine = (id: string) => setLines((current) => current.filter((line) => line.id !== id))

  return (
    <section className={styles.editor} aria-labelledby="invoice-editor-title">
      <header className={styles.header}>
        <h2 id="invoice-editor-title" className={styles.title}>Invoice {invoiceNumber}</h2>
        <p className={styles.meta}>Billed to {customer} · Issued {formatDay(ISSUED_ON, 'MMMM d, yyyy')}</p>
      </header>

      <table className={styles.lines}>
        <thead>
          <tr>
            <th scope="col">Description</th>
            <th scope="col">Qty</th>
            <th scope="col">Unit price</th>
            <th scope="col">Amount</th>
            <th scope="col"><span className={styles.visuallyHidden}>Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.id} data-test="invoice-line" data-id={line.id}>
              <td>
                <input
                  className={styles.input}
                  aria-label="Description"
                  value={line.description}
                  onChange={(event) => updateLine(line.id, { description: event.target.value })}
                  data-test="invoice-line-description"
                />
              </td>
              <td>
                <input
                  className={styles.number}
                  type="number"
                  min="0"
                  aria-label="Quantity"
                  value={line.quantity}
                  onChange={(event) => updateLine(line.id, { quantity: event.target.value })}
                  data-test="invoice-line-quantity"
                />
              </td>
              <td>
                <input
                  className={styles.number}
                  type="number"
                  min="0"
                  step="0.01"
                  aria-label="Unit price"
                  value={line.unitPrice}
                  onChange={(event) => updateLine(line.id, { unitPrice: event.target.value })}
                  data-test="invoice-line-price"
                />
              </td>
              <td className={styles.amount} data-test="invoice-line-total">{formatCurrency(lineTotal(line))}</td>
              <td>
                <button type="button" className={styles.remove} onClick={() => removeLine(line.id)} aria-label={`Remove ${line.description || 'line'}`} data-test="invoice-line-remove">
                  Remove
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <button type="button" className={styles.add} onClick={addLine} data-test="invoice-add-line">Add line item</button>

      <div className={styles.footer}>
        <label className={styles.field}>
          Tax
          <select value={taxRate} onChange={(event) => setTaxRate(event.target.value)} data-test="invoice-tax-rate">
            {TAX_RATES.map((rate) => <option key={rate.value} value={rate.value}>{rate.label}</option>)}
          </select>
        </label>
        <label className={styles.field}>
          Payment terms
          <select value={termDays} onChange={(event) => setTermDays(Number(event.target.value))} data-test="invoice-terms">
            {TERMS.map((days) => <option key={days} value={days}>Net {days}</option>)}
          </select>
        </label>
        <p className={styles.due} data-test="invoice-due">Due {formatDay(addDays(ISSUED_ON, termDays), 'MMMM d, yyyy')}</p>
        <dl className={styles.totals}>
          <dt>Subtotal</dt>
          <dd data-test="invoice-subtotal">{formatCurrency(totals.subtotal)}</dd>
          <dt>Tax</dt>
          <dd data-test="invoice-tax">{formatCurrency(totals.tax)}</dd>
          <dt className={styles.grand}>Total</dt>
          <dd className={styles.grand} data-test="invoice-total">{formatCurrency(totals.total)}</dd>
        </dl>
      </div>
    </section>
  )
}
