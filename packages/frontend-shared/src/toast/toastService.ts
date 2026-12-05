type ToastType = 'success' | 'error' | 'info' | 'warning'

export interface Toast {
  type: ToastType
  message: string
  /** Milliseconds until the toast closes itself, or `false` to keep it open until the user closes it */
  timeout?: number | false
  onClick?: () => void
  onClose?: () => void
}

type ToastListener = (toast: Toast) => void

const listeners = new Set<ToastListener>()

/**
 * Raises a toast from code that belongs to no UI framework, such as the urql
 * client. Whichever framework renders toasts subscribes with `onToast`.
 */
export function showToast (toast: Toast) {
  listeners.forEach((listener) => listener(toast))
}

export function onToast (listener: ToastListener): () => void {
  listeners.add(listener)

  return () => {
    listeners.delete(listener)
  }
}
