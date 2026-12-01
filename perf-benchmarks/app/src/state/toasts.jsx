import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

export const TOAST_DURATION_MS = 4000
const MAX_TOASTS = 4

const ToastContext = createContext(null)

export function ToastProvider ({ children }) {
  const [toasts, setToasts] = useState([])
  const timers = useRef(new Map())
  const seq = useRef(0)

  const dismiss = useCallback((id) => {
    clearTimeout(timers.current.get(id))
    timers.current.delete(id)
    setToasts((list) => list.filter((t) => t.id !== id))
  }, [])

  const push = useCallback((message, variant = 'success') => {
    const id = ++seq.current

    setToasts((list) => [...list, { id, message, variant }].slice(-MAX_TOASTS))
    timers.current.set(id, setTimeout(() => dismiss(id), TOAST_DURATION_MS))

    return id
  }, [dismiss])

  useEffect(() => () => {
    for (const t of timers.current.values()) clearTimeout(t)
  }, [])

  const value = useMemo(() => ({ toasts, push, dismiss }), [toasts, push, dismiss])

  return <ToastContext.Provider value={value}>{children}</ToastContext.Provider>
}

export const useToasts = () => useContext(ToastContext)

export function ToastViewport () {
  const { toasts, dismiss } = useToasts()

  return (
    <div className="toasts" data-test="toasts" aria-live="polite" aria-relevant="additions">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.variant}`} data-test="toast" data-id={t.id} data-variant={t.variant} role={t.variant === 'error' ? 'alert' : 'status'}>
          <span data-test="toast-message">{t.message}</span>
          <button type="button" className="toast-close" data-test="toast-close" aria-label="Dismiss notification" onClick={() => dismiss(t.id)}>×</button>
        </div>
      ))}
    </div>
  )
}
