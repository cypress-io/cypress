import { format, formatDistanceStrict, parseISO } from 'date-fns'

// Every date in the library is shown relative to this fixed "now", so rendered
// text is the same on every run and in every timezone-independent assertion.
export const REFERENCE_NOW = new Date(2026, 10, 1, 12, 0, 0)

export type ValueFormat = 'number' | 'currency' | 'percent'

const formatters: Record<ValueFormat, Intl.NumberFormat> = {
  number: new Intl.NumberFormat('en-US'),
  currency: new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }),
  percent: new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 }),
}

export function formatValue (value: number, kind: ValueFormat = 'number'): string {
  return formatters[kind].format(value)
}

export function formatCurrency (value: number): string {
  return formatters.currency.format(value)
}

export function toDate (value: string | Date): Date {
  return typeof value === 'string' ? parseISO(value) : value
}

export function formatDay (value: string | Date, pattern = 'MMM d, yyyy'): string {
  return format(toDate(value), pattern)
}

export function formatRelative (value: string | Date, now: Date = REFERENCE_NOW): string {
  const date = toDate(value)

  if (Math.abs(now.getTime() - date.getTime()) < 60_000) return 'just now'

  return date < now ? `${formatDistanceStrict(date, now)} ago` : `in ${formatDistanceStrict(now, date)}`
}

export function pluralize (count: number, singular: string, plural = `${singular}s`): string {
  return `${formatValue(count)} ${count === 1 ? singular : plural}`
}
