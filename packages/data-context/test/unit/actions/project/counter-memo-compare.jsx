import React from 'react'

function Counter ({ count, onIncrement }) {
  return <p onClick={onIncrement}>count: {count}</p>
}

const areEqual = (prevProps, nextProps) => prevProps.count === nextProps.count

export default React.memo(Counter, areEqual)
