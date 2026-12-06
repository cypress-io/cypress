/** @jsxImportSource react */
import { useEffect, useState } from 'react'

export interface CounterProps {
  label: string
  count: number
  owner?: { name: string }
  onIncrement?: () => void
  onPropsReceived?: (props: CounterProps) => void
  onUnmount?: () => void
}

export function Counter (props: CounterProps) {
  const { label, count, owner, onIncrement, onPropsReceived, onUnmount } = props
  const [clicks, setClicks] = useState(0)

  useEffect(() => {
    onPropsReceived?.(props)
  })

  useEffect(() => onUnmount, [onUnmount])

  return (
    <section data-cy="react-counter">
      <p data-cy="react-label">{label}: {count}</p>
      {owner && <p data-cy="react-owner">Owner: {owner.name}</p>}
      <p data-cy="react-clicks">React clicks: {clicks}</p>
      <button type="button" onClick={() => setClicks((value) => value + 1)}>Click in React</button>
      <button type="button" onClick={onIncrement}>Increment from React</button>
    </section>
  )
}
