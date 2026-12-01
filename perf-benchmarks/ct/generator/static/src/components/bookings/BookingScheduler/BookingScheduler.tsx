import { useCallback, useMemo, useState } from 'react'
import clsx from 'clsx'
import { addDays, format, parseISO } from 'date-fns'
import { useEscapeKey } from '../../../hooks/useEscapeKey'
import * as styles from './BookingScheduler.module.css'

const SLOTS = ['09:00', '10:30', '12:00', '13:30', '15:00', '16:30']
const PARTY_SIZES = [1, 2, 3, 4, 5, 6]

interface Booking {
  day: string
  slot: string
  guests: number
}

// Slots already taken when the scheduler opens: a fixed pattern per day so the
// grid looks lived-in without random data.
function initiallyBooked (dayIndex: number, slotIndex: number): boolean {
  return (dayIndex + slotIndex) % 3 === 0
}

interface BookingSchedulerProps {
  startDate?: string
  location?: string
}

export function BookingScheduler ({ startDate = '2026-11-02', location = 'Fernhill Climbing Wall' }: BookingSchedulerProps) {
  const days = useMemo(() => {
    const first = parseISO(startDate)

    return Array.from({ length: 7 }, (_, index) => addDays(first, index))
  }, [startDate])

  const [dayIndex, setDayIndex] = useState(0)
  const [slot, setSlot] = useState<string | null>(null)
  const [guests, setGuests] = useState(2)
  const [confirming, setConfirming] = useState(false)
  const [bookings, setBookings] = useState<Booking[]>([])

  const dayKey = format(days[dayIndex], 'yyyy-MM-dd')
  const describe = (booking: { day: string, slot: string }) => `${format(parseISO(booking.day), 'EEEE, MMMM d')} at ${booking.slot}`
  const isBooked = (slotIndex: number) => initiallyBooked(dayIndex, slotIndex) ||
    bookings.some((booking) => booking.day === dayKey && booking.slot === SLOTS[slotIndex])

  const closeDialog = useCallback(() => setConfirming(false), [])

  useEscapeKey(confirming, closeDialog)

  const confirm = () => {
    if (!slot) return

    setBookings((current) => [...current, { day: dayKey, slot, guests }])
    setSlot(null)
    setConfirming(false)
  }

  const latest = bookings[bookings.length - 1]

  return (
    <section className={styles.scheduler} aria-labelledby="booking-title">
      <header className={styles.header}>
        <h2 id="booking-title" className={styles.title}>Book a session</h2>
        <p className={styles.location}>{location}</p>
      </header>

      <div className={styles.days} role="group" aria-label="Day">
        {days.map((day, index) => (
          <button
            key={day.toISOString()}
            type="button"
            className={clsx(styles.day, index === dayIndex && styles.active)}
            aria-pressed={index === dayIndex}
            onClick={() => {
              setDayIndex(index)
              setSlot(null)
            }}
            data-test="booking-day"
            data-id={format(day, 'yyyy-MM-dd')}
          >
            {format(day, 'EEE d')}
          </button>
        ))}
      </div>

      <div className={styles.slots} role="group" aria-label="Time">
        {SLOTS.map((time, index) => (
          <button
            key={time}
            type="button"
            className={clsx(styles.slot, slot === time && styles.active)}
            disabled={isBooked(index)}
            aria-pressed={slot === time}
            onClick={() => setSlot(time)}
            data-test="booking-slot"
            data-id={time}
          >
            {time}
          </button>
        ))}
      </div>

      <div className={styles.actions}>
        <label className={styles.party}>
          Guests
          <select value={guests} onChange={(event) => setGuests(Number(event.target.value))} data-test="booking-party">
            {PARTY_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>
        <button type="button" className={styles.primary} disabled={!slot} onClick={() => setConfirming(true)} data-test="booking-submit">
          Book
        </button>
      </div>

      {latest && (
        <p className={styles.confirmation} role="status" data-test="booking-confirmation">
          Booked {describe(latest)}
        </p>
      )}

      {confirming && slot && (
        <div className={styles.backdrop}>
          <div className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="booking-dialog-title" data-test="booking-modal">
            <h3 id="booking-dialog-title">Confirm booking</h3>
            <p data-test="booking-summary">
              {describe({ day: dayKey, slot })} for {guests} {guests === 1 ? 'guest' : 'guests'}
            </p>
            <div className={styles.dialogActions}>
              <button type="button" onClick={closeDialog} data-test="booking-cancel">Cancel</button>
              <button type="button" className={styles.primary} onClick={confirm} data-test="booking-confirm">Confirm</button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
