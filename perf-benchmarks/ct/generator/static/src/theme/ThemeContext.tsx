import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'

export type Density = 'comfortable' | 'compact'

export interface ThemeValue {
  density: Density
  locale: string
  currency: string
  setDensity: (density: Density) => void
}

const ThemeContext = createContext<ThemeValue | null>(null)

const fallbackTheme: ThemeValue = {
  density: 'comfortable',
  locale: 'en-US',
  currency: 'USD',
  setDensity: () => {},
}

interface ThemeProviderProps {
  children: ReactNode
  initialDensity?: Density
}

export function ThemeProvider ({ children, initialDensity = 'comfortable' }: ThemeProviderProps) {
  const [density, setDensity] = useState<Density>(initialDensity)
  const value = useMemo<ThemeValue>(() => ({ density, setDensity, locale: 'en-US', currency: 'USD' }), [density])

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme (): ThemeValue {
  return useContext(ThemeContext) ?? fallbackTheme
}
