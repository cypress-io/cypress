import { useState } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { Field, fieldProps } from '../components/ui.jsx'
import { isValidEmail } from '../lib/geo.js'
import { safeNext, ssoOrigin, useTitle } from '../lib/hooks.js'
import { useAuth } from '../state/auth.jsx'
import { useToasts } from '../state/toasts.jsx'

export const SSO_STATE_KEY = 'fh_sso_state'
export const SSO_NEXT_KEY = 'fh_sso_next'

function randomState () {
  const bytes = new Uint8Array(16)

  crypto.getRandomValues(bytes)

  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function startSso (next) {
  const state = randomState()

  sessionStorage.setItem(SSO_STATE_KEY, state)
  sessionStorage.setItem(SSO_NEXT_KEY, next)

  const url = new URL('/authorize', ssoOrigin())

  url.searchParams.set('client_id', 'fernhill')
  url.searchParams.set('redirect_uri', `${window.location.origin}/sso/callback`)
  url.searchParams.set('state', state)
  window.location.assign(url.toString())
}

export function Login () {
  useTitle('Sign in')

  const auth = useAuth()
  const navigate = useNavigate()
  const { push } = useToasts()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const [form, setForm] = useState({ email: '', password: '', remember: false })
  const [showPassword, setShowPassword] = useState(false)
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState(null)
  const [submitting, setSubmitting] = useState(false)

  if (auth.status === 'ready' && auth.user && !submitting) return <Navigate to={next} replace />

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))

  const submit = async (e) => {
    e.preventDefault()

    const nextErrors = {}

    if (!form.email.trim()) nextErrors.email = 'Enter your email address'
    else if (!isValidEmail(form.email)) nextErrors.email = 'Enter a valid email address'
    if (!form.password) nextErrors.password = 'Enter your password'

    setErrors(nextErrors)
    setFormError(null)

    if (Object.keys(nextErrors).length) return

    setSubmitting(true)

    try {
      const user = await auth.login(form.email.trim(), form.password, form.remember)

      push(`Welcome back, ${user.name.split(' ')[0]}!`)
      navigate(next, { replace: true })
    } catch (err) {
      setFormError({ status: err.status, message: err.message })
      setSubmitting(false)
    }
  }

  return (
    <section className="page narrow auth-page" data-test="login-page">
      <h1>Sign in</h1>
      <p className="muted">Welcome back. Sign in to check out faster and track your orders.</p>
      {formError && (
        <div className={`alert ${formError.status === 423 ? 'alert-warning' : 'alert-error'}`} role="alert" data-test="login-error" data-status={formError.status}>
          {formError.message}
          {formError.status === 423 && <> <Link to="/forgot-password" data-test="login-locked-reset">Reset your password</Link></>}
        </div>
      )}
      <form onSubmit={submit} noValidate data-test="login-form">
        <Field id="login-email" label="Email" error={errors.email} errorTest="login-error-email">
          <input type="email" autoComplete="username" value={form.email} onChange={set('email')} {...fieldProps('login-email', 'login-email', errors.email)} />
        </Field>
        <Field id="login-password" label="Password" error={errors.password} errorTest="login-error-password">
          <div className="input-group">
            <input type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={form.password} onChange={set('password')} {...fieldProps('login-password', 'login-password', errors.password)} />
            <button type="button" className="input-addon" data-test="login-toggle-password" aria-pressed={showPassword} aria-controls="login-password" onClick={() => setShowPassword((s) => !s)}>
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
        </Field>
        <div className="form-row-between">
          <label className="checkbox">
            <input type="checkbox" checked={form.remember} onChange={set('remember')} data-test="login-remember" />
            Remember me for 30 days
          </label>
          <Link to="/forgot-password" data-test="login-forgot">Forgot password?</Link>
        </div>
        <button type="submit" className="btn btn-block" data-test="login-submit" disabled={submitting}>{submitting ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <div className="divider"><span>or</span></div>
      <button type="button" className="btn btn-block btn-ghost" data-test="login-sso" onClick={() => startSso(next)}>Sign in with FernID</button>
    </section>
  )
}
