/** @jsxImportSource react */
import { memo, useEffect, useState } from 'react'

interface Owner {
  name: string
}

export interface CounterProps {
  label: string
  count: number
  owner?: Owner
  onIncrement?: () => void
  onPropsReceived?: (props: CounterProps) => void
  onUnmount?: () => void
}

const MemoizedOwner = memo(function MemoizedOwner ({ owner }: { owner: Owner }) {
  return <p data-cy="react-memo-owner">Memoized owner: {owner.name}</p>
})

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
      {owner && <MemoizedOwner owner={owner} />}
      <p data-cy="react-clicks">React clicks: {clicks}</p>
      <button type="button" onClick={() => setClicks((value) => value + 1)}>Click in React</button>
      <button type="button" onClick={onIncrement}>Increment from React</button>
    </section>
  )
}

export function Summary ({ label }: { label: string }) {
  return <p data-cy="react-summary">Summary of {label}</p>
}
