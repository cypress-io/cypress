import React, { memo } from 'react'

export const CounterLabel = ({ count }) => <span>count: {count}</span>

CounterLabel.displayName = 'Label'

function Counter () {
  const [count, setCount] = React.useState(0)

  return <p onClick={() => setCount(count + 1)}><CounterLabel count={count} /></p>
}

export default memo(Counter)
