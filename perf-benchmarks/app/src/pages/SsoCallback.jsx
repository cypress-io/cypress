import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Spinner } from '../components/ui.jsx'
import { api } from '../lib/api.js'
import { safeNext, useTitle } from '../lib/hooks.js'
import { useAuth } from '../state/auth.jsx'
import { useToasts } from '../state/toasts.jsx'
import { SSO_NEXT_KEY, SSO_STATE_KEY } from './Login.jsx'

export function SsoCallback () {
  useTitle('Signing in')

  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { setUser } = useAuth()
  const { push } = useToasts()
  const [error, setError] = useState(null)
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return

    started.current = true

    const expected = sessionStorage.getItem(SSO_STATE_KEY)
    const next = safeNext(sessionStorage.getItem(SSO_NEXT_KEY))

    if (params.get('error') === 'access_denied') {
      sessionStorage.removeItem(SSO_STATE_KEY)
      setError({ kind: 'cancelled', message: 'Sign-in with FernID was cancelled.' })

      return
    }

    if (!params.get('state') || params.get('state') !== expected) {
      setError({ kind: 'state', message: 'We couldn\'t verify this sign-in request. Please try again.' })

      return
    }

    sessionStorage.removeItem(SSO_STATE_KEY)
    sessionStorage.removeItem(SSO_NEXT_KEY)

    api('/api/auth/sso', { method: 'POST', body: { code: params.get('code') } })
      .then(({ user }) => {
        setUser(user)
        push(`Signed in with FernID as ${user.name}`)
        navigate(next, { replace: true })
      })
      .catch((err) => setError({ kind: 'code', message: err.message }))
  }, [params, navigate, setUser, push])

  if (error) {
    return (
      <section className="page narrow state" data-test="sso-callback">
        <h1>Couldn't sign you in</h1>
        <p className="alert alert-error" role="alert" data-test="sso-callback-error" data-kind={error.kind}>{error.message}</p>
        <Link to="/login" className="btn" data-test="sso-callback-retry">Back to sign in</Link>
      </section>
    )
  }

  return (
    <section className="page narrow state" data-test="sso-callback">
      <Spinner label="Signing you in" test="sso-callback-loading" />
      <p>Signing you in with FernID…</p>
    </section>
  )
}
