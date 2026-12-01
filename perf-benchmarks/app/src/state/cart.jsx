import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { readJson, writeJson } from '../lib/hooks.js'

export const CART_KEY = 'fh_cart'
export const PROMO_KEY = 'fh_promo'
export const MAX_LINE_QTY = 10

const CartContext = createContext(null)

const isLine = (l) => l && Number.isInteger(Number(l.productId)) && typeof l.variantId === 'string' && Number(l.qty) > 0

function readCart () {
  const raw = readJson(window.localStorage, CART_KEY, [])

  return Array.isArray(raw) ? raw.filter(isLine).map((l) => ({ productId: Number(l.productId), variantId: l.variantId, qty: Math.min(MAX_LINE_QTY, Math.floor(Number(l.qty))) })) : []
}

const readPromo = () => {
  try {
    return window.localStorage.getItem(PROMO_KEY) || null
  } catch {
    return null
  }
}

export function CartProvider ({ children }) {
  const [lines, setLines] = useState(readCart)
  const [promoCode, setPromoState] = useState(readPromo)
  const linesRef = useRef(lines)

  const commit = useCallback((next) => {
    linesRef.current = next
    writeJson(window.localStorage, CART_KEY, next)
    setLines(next)
  }, [])

  // Another tab (or a test) can change the cart in storage directly.
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === CART_KEY || e.key === null) {
        linesRef.current = readCart()
        setLines(linesRef.current)
      }

      if (e.key === PROMO_KEY || e.key === null) setPromoState(readPromo())
    }

    window.addEventListener('storage', onStorage)

    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const value = useMemo(() => ({
    lines,
    promoCode,
    count: lines.reduce((n, l) => n + l.qty, 0),
    // Returns the quantity that ended up in the cart for this variant.
    add (productId, variantId, qty = 1) {
      const current = linesRef.current
      const existing = current.find((l) => l.variantId === variantId)
      const nextQty = Math.min(MAX_LINE_QTY, (existing?.qty ?? 0) + qty)
      const next = existing
        ? current.map((l) => (l.variantId === variantId ? { ...l, qty: nextQty } : l))
        : [...current, { productId: Number(productId), variantId, qty: nextQty }]

      commit(next)

      return { qty: nextQty, capped: (existing?.qty ?? 0) + qty > MAX_LINE_QTY }
    },
    setQty (variantId, qty) {
      commit(linesRef.current.map((l) => (l.variantId === variantId ? { ...l, qty: Math.max(1, Math.min(MAX_LINE_QTY, qty)) } : l)))
    },
    remove (variantId) {
      commit(linesRef.current.filter((l) => l.variantId !== variantId))
    },
    clear () {
      commit([])
    },
    setPromo (code) {
      try {
        if (code) window.localStorage.setItem(PROMO_KEY, code)
        else window.localStorage.removeItem(PROMO_KEY)
      } catch {
        // Ignore storage failures; the promo still applies for this page view.
      }

      setPromoState(code || null)
    },
  }), [lines, promoCode, commit])

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>
}

export const useCart = () => useContext(CartContext)
