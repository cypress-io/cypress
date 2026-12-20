import React, { forwardRef } from 'react'

function Counter (props, ref) {
  const [count, setCount] = React.useState(0)

  return <p ref={ref} onClick={() => setCount(count + 1)}>count: {count}</p>
}

export default forwardRef(Counter)
