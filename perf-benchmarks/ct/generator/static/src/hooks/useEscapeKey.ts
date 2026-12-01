import { useEffect } from 'react'

export function useEscapeKey (active: boolean, onEscape: () => void) {
  useEffect(() => {
    if (!active) return undefined

    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onEscape()
    }

    document.addEventListener('keydown', handler)

    return () => document.removeEventListener('keydown', handler)
  }, [active, onEscape])
}
