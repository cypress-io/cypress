import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ErrorState, Spinner } from '../components/ui.jsx'
import { api } from '../lib/api.js'
import { formatDate } from '../lib/format.js'
import { useLoad, useTitle } from '../lib/hooks.js'

export const JOURNAL_PAGE_SIZE = 20
export const BACK_TO_TOP_AFTER_PX = 800

export function Journal () {
  useTitle('Journal')

  const [posts, setPosts] = useState([])
  const [cursor, setCursor] = useState(null)
  const [status, setStatus] = useState('idle')
  const [done, setDone] = useState(false)
  const [showTop, setShowTop] = useState(false)
  const sentinel = useRef(null)
  const loading = useRef(false)

  const loadMore = useCallback(async () => {
    if (loading.current || done) return

    loading.current = true
    setStatus('loading')

    try {
      const data = await api(`/api/posts?limit=${JOURNAL_PAGE_SIZE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)

      setPosts((p) => [...p, ...data.items])
      setCursor(data.nextCursor)
      setDone(!data.nextCursor)
      setStatus('ready')
    } catch {
      setStatus('error')
    } finally {
      loading.current = false
    }
  }, [cursor, done])

  // First page on mount; later pages when the sentinel scrolls into view.
  useEffect(() => {
    if (status === 'idle') loadMore()
  }, [status, loadMore])

  useEffect(() => {
    const el = sentinel.current

    if (!el || done || status !== 'ready') return undefined

    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) loadMore()
    })

    io.observe(el)

    return () => io.disconnect()
  }, [loadMore, done, status])

  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > BACK_TO_TOP_AFTER_PX)

    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })

    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const toTop = () => {
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches

    window.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' })
  }

  return (
    <div className="page journal" data-test="journal">
      <div className="page-head">
        <h1>The Fernhill Journal</h1>
        <p className="muted">Field notes, gear care and trip reports from our guides and customers.</p>
      </div>
      <ol className="post-list" data-test="journal-list">
        {posts.map((p) => (
          <li key={p.id} className="post-card" data-test="journal-post" data-id={p.id}>
            <img src={p.image} alt="" width="1200" height="600" loading="lazy" />
            <div>
              <h2 className="post-title"><Link to={`/journal/${p.id}`} data-test="journal-post-title">{p.title}</Link></h2>
              <p className="muted small"><span data-test="journal-post-author">{p.author}</span> · <time dateTime={p.publishedAt} data-test="journal-post-date">{formatDate(p.publishedAt)}</time> · {p.readMinutes} min read</p>
              <p data-test="journal-post-excerpt">{p.excerpt}</p>
            </div>
          </li>
        ))}
      </ol>
      {status === 'loading' && <div className="center" data-test="journal-loading"><Spinner label="Loading more posts" /></div>}
      {status === 'error' && <ErrorState test="journal-error" retryTest="journal-retry" message="We couldn't load more posts." onRetry={loadMore} />}
      {!done && <div ref={sentinel} className="sentinel" data-test="journal-sentinel" aria-hidden="true" />}
      {done && <p className="end-message" data-test="journal-end">You're all caught up</p>}
      {showTop && <button type="button" className="btn back-to-top" data-test="journal-back-to-top" onClick={toTop}>Back to top</button>}
    </div>
  )
}

export function JournalPost () {
  const { id } = useParams()
  const post = useLoad(`/api/posts/${encodeURIComponent(id)}`)

  useTitle(post.data?.title ?? 'Journal')

  if (post.error?.status === 404) {
    return <section className="page narrow state" data-test="journal-post-not-found"><h1>Post not found</h1><Link to="/journal" className="btn">Back to the Journal</Link></section>
  }

  if (post.status === 'error') return <div className="page"><ErrorState test="journal-article-error" retryTest="journal-article-retry" onRetry={post.reload} /></div>
  if (!post.data) return <div className="page page-loading"><Spinner label="Loading post" test="journal-article-loading" /></div>

  const p = post.data

  return (
    <article className="page narrow article" data-test="journal-article" data-id={p.id}>
      <p><Link to="/journal" data-test="journal-back">← The Journal</Link></p>
      <h1 data-test="journal-article-title">{p.title}</h1>
      <p className="muted">{p.author} · <time dateTime={p.publishedAt}>{formatDate(p.publishedAt)}</time> · {p.readMinutes} min read</p>
      <img src={p.image} alt="" width="1200" height="600" />
      {p.body.map((para, i) => <p key={i}>{para}</p>)}
    </article>
  )
}
