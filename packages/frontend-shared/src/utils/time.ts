const SECONDS_IN_DAY = 24 * 60 * 60

// Largest first. Month and year are average lengths in the Gregorian calendar.
const TIME_AGO_UNITS: { unit: Intl.RelativeTimeFormatUnit, seconds: number }[] = [
  { unit: 'year', seconds: 365.2425 * SECONDS_IN_DAY },
  { unit: 'month', seconds: 30.44 * SECONDS_IN_DAY },
  { unit: 'week', seconds: 7 * SECONDS_IN_DAY },
  { unit: 'day', seconds: SECONDS_IN_DAY },
  { unit: 'hour', seconds: 60 * 60 },
  { unit: 'minute', seconds: 60 },
]

const relativeTimeFormat = new Intl.RelativeTimeFormat('en-US', { numeric: 'always' })

// `2 minutes ago`, `in 3 weeks`, or `just now` / `in a moment` under 30 seconds.
// Each unit takes over once the next smaller one would round up to it, so 59m30s
// reads `1 hour ago` rather than `60 minutes ago`.
export function getTimeAgo (iso8601: string) {
  const secondsFromNow = (new Date(iso8601).getTime() - Date.now()) / 1000
  const elapsed = Math.abs(secondsFromNow)

  for (let i = 0; i < TIME_AGO_UNITS.length; i++) {
    const { unit, seconds } = TIME_AGO_UNITS[i]
    const smallerUnitSeconds = TIME_AGO_UNITS[i + 1]?.seconds ?? seconds

    if (elapsed >= seconds - smallerUnitSeconds / 2) {
      return relativeTimeFormat.format(Math.sign(secondsFromNow) * Math.round(elapsed / seconds), unit)
    }
  }

  return secondsFromNow > 0 ? 'in a moment' : 'just now'
}

export function getDurationString (totalSeconds: number): string {
  const roundedTotalSeconds = Math.floor(totalSeconds / 1000)
  const seconds = roundedTotalSeconds % 60
  const roundedTotalMinutes = Math.floor(roundedTotalSeconds / 60)
  const minutes = roundedTotalMinutes % 60
  const roundedTotalHours = Math.floor(roundedTotalMinutes / 60)
  const hours = roundedTotalHours % 60

  if (hours) {
    return `${hours}:${
    minutes.toLocaleString('en-US', { minimumIntegerDigits: 2, useGrouping: false })
    }:${
    seconds.toLocaleString('en-US', { minimumIntegerDigits: 2, useGrouping: false })
    }`
  }

  return `${
    minutes
    }:${
    seconds.toLocaleString('en-US', { minimumIntegerDigits: 2, useGrouping: false })
    }`
}
