import { useCallback, useMemo, useState } from 'react'
import clsx from 'clsx'
import { useEscapeKey } from '../../../hooks/useEscapeKey'
import { useFormState, type FieldErrors } from '../../../hooks/useFormState'
import { formatCurrency, pluralize } from '../../../utils/format'
import * as styles from './InventoryManager.module.css'

export interface Product {
  sku: string
  name: string
  category: string
  stock: number
  price: number
}

interface ProductForm extends Record<string, string | boolean> {
  name: string
  sku: string
  category: string
  stock: string
  price: string
}

const CATEGORIES = ['Jackets', 'Footwear', 'Packs', 'Tents', 'Sleeping', 'Climbing', 'Accessories', 'Kitchen']
const SKU_PATTERN = /^[A-Z]{2,3}-\d{4}$/

export const startingProducts: Product[] = [
  { sku: 'TR-2041', name: 'Ridgeline 2P Tent', category: 'Tents', stock: 14, price: 329 },
  { sku: 'SB-1180', name: 'Alpine Down Sleeping Bag', category: 'Sleeping', stock: 3, price: 249.5 },
  { sku: 'FW-3302', name: 'Granite Trail Boot', category: 'Footwear', stock: 22, price: 189 },
  { sku: 'AC-0457', name: 'Summit Headlamp', category: 'Accessories', stock: 4, price: 39.95 },
  { sku: 'KT-7719', name: 'Ember Camp Stove', category: 'Kitchen', stock: 9, price: 89 },
]

const emptyForm: ProductForm = { name: '', sku: '', category: 'Jackets', stock: '', price: '' }

function validateProduct (values: ProductForm): FieldErrors<ProductForm> {
  const errors: FieldErrors<ProductForm> = {}

  if (!values.name.trim()) errors.name = 'Enter a product name'
  if (!SKU_PATTERN.test(values.sku.trim())) errors.sku = 'Use the format ABC-1234'
  if (!/^\d+$/.test(values.stock)) errors.stock = 'Enter a whole number'
  if (!(Number(values.price) > 0)) errors.price = 'Enter a price above zero'

  return errors
}

interface InventoryManagerProps {
  lowStockThreshold?: number
}

export function InventoryManager ({ lowStockThreshold = 5 }: InventoryManagerProps) {
  const [products, setProducts] = useState<Product[]>(startingProducts)
  const [adding, setAdding] = useState(false)
  const form = useFormState(emptyForm, validateProduct)

  const lowCount = useMemo(() => products.filter((product) => product.stock < lowStockThreshold).length, [products, lowStockThreshold])

  const { reset } = form
  const closeDialog = useCallback(() => {
    setAdding(false)
    reset()
  }, [reset])

  useEscapeKey(adding, closeDialog)

  const adjust = (sku: string, delta: number) => {
    setProducts((current) => current.map((product) => (product.sku === sku ? { ...product, stock: Math.max(0, product.stock + delta) } : product)))
  }

  const save = () => form.submit((values) => {
    setProducts((current) => [...current, {
      sku: values.sku.trim(),
      name: values.name.trim(),
      category: values.category,
      stock: Number(values.stock),
      price: Number(values.price),
    }])
    closeDialog()
  })

  const input = (key: 'name' | 'sku' | 'stock' | 'price', label: string, type = 'text') => (
    <label className={styles.field}>
      {label}
      <input type={type} className={styles.input} {...form.bind(key)} data-test={key === 'stock' ? 'inventory-stock-input' : `inventory-${key}`} />
      {form.errors[key] && <span className={styles.error} data-test={`inventory-error-${key}`}>{form.errors[key]}</span>}
    </label>
  )

  return (
    <section className={styles.panel} aria-labelledby="inventory-title">
      <header className={styles.header}>
        <h2 id="inventory-title" className={styles.title}>Inventory</h2>
        <span className={clsx(styles.lowCount, lowCount > 0 && styles.alert)} data-test="inventory-low-count">
          {pluralize(lowCount, 'item')} low on stock
        </span>
        <button type="button" className={styles.primary} onClick={() => setAdding(true)} data-test="inventory-open-add">Add product</button>
      </header>

      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">SKU</th>
            <th scope="col">Product</th>
            <th scope="col">Price</th>
            <th scope="col">Stock</th>
          </tr>
        </thead>
        <tbody>
          {products.map((product) => (
            <tr key={product.sku} data-test="inventory-row" data-id={product.sku}>
              <td className={styles.sku}>{product.sku}</td>
              <td>
                {product.name}
                <small className={styles.category}>{product.category}</small>
                {product.stock < lowStockThreshold && <span className={styles.badge} data-test="inventory-low">Low stock</span>}
              </td>
              <td>{formatCurrency(product.price)}</td>
              <td className={styles.stepper}>
                <button type="button" aria-label={`Decrease stock of ${product.name}`} onClick={() => adjust(product.sku, -1)} data-test="inventory-decrement">−</button>
                <span data-test="inventory-stock">{product.stock}</span>
                <button type="button" aria-label={`Increase stock of ${product.name}`} onClick={() => adjust(product.sku, 1)} data-test="inventory-increment">+</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {adding && (
        <div className={styles.backdrop}>
          <div className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="inventory-dialog-title" data-test="inventory-modal">
            <h3 id="inventory-dialog-title">New product</h3>
            {input('name', 'Name')}
            {input('sku', 'SKU')}
            <label className={styles.field}>
              Category
              <select className={styles.input} {...form.bind('category')} data-test="inventory-category">
                {CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
              </select>
            </label>
            {input('stock', 'Stock', 'number')}
            {input('price', 'Price', 'number')}
            <div className={styles.dialogActions}>
              <button type="button" onClick={closeDialog} data-test="inventory-cancel">Cancel</button>
              <button type="button" className={styles.primary} onClick={save} data-test="inventory-save">Save product</button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
