import { useEffect, useMemo, useState } from 'react'

export function usePagination<T> (items: readonly T[], pageSize: number) {
  const [page, setPage] = useState(1)
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize))

  useEffect(() => {
    if (page > pageCount) setPage(pageCount)
  }, [page, pageCount])

  const pageItems = useMemo(() => items.slice((page - 1) * pageSize, page * pageSize), [items, page, pageSize])

  return {
    page,
    pageCount,
    pageItems,
    firstIndex: items.length === 0 ? 0 : (page - 1) * pageSize + 1,
    lastIndex: Math.min(page * pageSize, items.length),
    hasPrevious: page > 1,
    hasNext: page < pageCount,
    previous: () => setPage((p) => Math.max(1, p - 1)),
    next: () => setPage((p) => Math.min(pageCount, p + 1)),
    reset: () => setPage(1),
  }
}
