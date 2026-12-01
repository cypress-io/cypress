import { useCallback, useEffect, useState } from 'react'
import { api } from './api.js'

// POST /api/cart/quote again whenever the lines, promo code or shipping method
// change. The previous quote stays on screen (marked loading) until the new
// one arrives.
export function useQuote (lines, promoCode, shippingMethod) {
  const [state, setState] = useState({ status: lines.length ? 'loading' : 'empty', quote: null, error: null })
  const key = JSON.stringify({ lines, promoCode, shippingMethod })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!lines.length) {
      setState({ status: 'empty', quote: null, error: null })

      return undefined
    }

    let stale = false

    setState((s) => ({ ...s, status: 'loading', error: null }))
    api('/api/cart/quote', { method: 'POST', body: { lines, promoCode: promoCode || undefined, shippingMethod } })
      .then((quote) => !stale && setState({ status: 'ready', quote, error: null }))
      .catch((error) => !stale && setState((s) => ({ ...s, status: 'error', error })))

    return () => { stale = true }
  }, [key, attempt]) // eslint-disable-line react-hooks/exhaustive-deps

  const retry = useCallback(() => setAttempt((n) => n + 1), [])

  return { ...state, retry }
}
