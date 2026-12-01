import { useCallback, useMemo, useState } from 'react'

export type SortDirection = 'ascending' | 'descending'

export interface SortState<K extends string> {
  key: K
  direction: SortDirection
}

type Comparable = string | number | Date | null | undefined

function compare (a: Comparable, b: Comparable): number {
  if (a == null && b == null) return 0
  if (a == null) return -1
  if (b == null) return 1
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime()
  if (typeof a === 'number' && typeof b === 'number') return a - b

  return String(a).localeCompare(String(b))
}

export function useSortedRows<T, K extends string> (
  rows: readonly T[],
  getValue: (row: T, key: K) => Comparable,
  initial: SortState<K>,
) {
  const [sort, setSort] = useState<SortState<K>>(initial)

  const sorted = useMemo(() => {
    const copy = [...rows]

    copy.sort((a, b) => {
      const result = compare(getValue(a, sort.key), getValue(b, sort.key))

      return sort.direction === 'ascending' ? result : -result
    })

    return copy
  }, [rows, getValue, sort])

  const toggleSort = useCallback((key: K) => {
    setSort((current) => (current.key === key
      ? { key, direction: current.direction === 'ascending' ? 'descending' : 'ascending' }
      : { key, direction: 'ascending' }))
  }, [])

  const ariaSort = useCallback((key: K): SortDirection | 'none' => (sort.key === key ? sort.direction : 'none'), [sort])

  return { sorted, sort, toggleSort, ariaSort }
}
