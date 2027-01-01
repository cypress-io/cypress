import React from 'react'

const views = {
  CounterView: ({ count }: { count: number }) => <p>count: {count}</p>,
}

export const { CounterView } = views

export const Counter = () => {
  const [count, setCount] = React.useState(0)

  return <p onClick={() => setCount(count + 1)}>count: {count}</p>
}
