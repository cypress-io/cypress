export const RATES = { USD: 1, EUR: 0.92, GBP: 0.79 }

const formatters = {}

export function formatMoney (usd, currency = 'USD') {
  const rate = RATES[currency] ?? 1
  const value = Math.round(usd * rate * 100) / 100

  formatters[currency] ??= new Intl.NumberFormat('en-US', { style: 'currency', currency })

  return formatters[currency].format(value)
}

const dateFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const dateTimeFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })

export const formatDate = (iso) => dateFmt.format(new Date(iso))
export const formatDateTime = (iso) => `${dateTimeFmt.format(new Date(iso))} UTC`
export const formatNumber = (n) => new Intl.NumberFormat('en-US').format(n)
export const plural = (n, one, many = `${one}s`) => `${formatNumber(n)} ${n === 1 ? one : many}`
export const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1)
export const optionsLabel = (options = {}) => Object.entries(options).map(([k, v]) => `${k}: ${v}`).join(' · ')
