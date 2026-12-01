import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Field, fieldProps } from '../components/ui.jsx'
import { api } from '../lib/api.js'
import { isValidEmail } from '../lib/geo.js'
import { useTitle } from '../lib/hooks.js'

export function ForgotPassword () {
  useTitle('Forgot password')

  const [email, setEmail] = useState('')
  const [error, setError] = useState(null)
  const [status, setStatus] = useState('idle')
  const [sentTo, setSentTo] = useState('')

  const submit = async (e) => {
    e.preventDefault()

    if (!isValidEmail(email)) {
      setError(email.trim() ? 'Enter a valid email address' : 'Enter your email address')

      return
    }

    setError(null)
    setStatus('submitting')

    try {
      await api('/api/auth/forgot', { method: 'POST', body: { email: email.trim() } })
      setSentTo(email.trim())
      setStatus('sent')
    } catch (err) {
      setError(err.message)
      setStatus('idle')
    }
  }

  return (
    <section className="page narrow auth-page" data-test="forgot-page">
      <h1>Reset your password</h1>
      {status === 'sent'
        ? (
          <div className="alert alert-success" role="status" data-test="forgot-success">
            If an account exists for <strong>{sentTo}</strong>, we've sent a link to reset your password. It expires in 1 hour.
          </div>
          )
        : (
          <form onSubmit={submit} noValidate data-test="forgot-form">
            <p className="muted">Enter the email you use for Fernhill and we'll send you a reset link.</p>
            <Field id="forgot-email" label="Email" error={error} errorTest="forgot-error-email">
              <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} {...fieldProps('forgot-email', 'forgot-email', error)} />
            </Field>
            <button type="submit" className="btn btn-block" data-test="forgot-submit" disabled={status === 'submitting'}>{status === 'submitting' ? 'Sending…' : 'Send reset link'}</button>
          </form>
          )}
      <p className="center"><Link to="/login" data-test="forgot-back">Back to sign in</Link></p>
    </section>
  )
}

export function ResetPassword () {
  useTitle('Choose a new password')

  const [params] = useSearchParams()
  const token = params.get('token')
  const [form, setForm] = useState({ password: '', confirm: '' })
  const [errors, setErrors] = useState({})
  const [serverError, setServerError] = useState(token ? null : 'This reset link is invalid or has already been used.')
  const [status, setStatus] = useState('idle')

  const submit = async (e) => {
    e.preventDefault()

    const next = {}

    if (form.password.length < 8) next.password = 'Use at least 8 characters'
    if (!form.confirm) next.confirm = 'Re-enter your new password'
    else if (form.confirm !== form.password) next.confirm = 'Passwords don\'t match'

    setErrors(next)

    if (Object.keys(next).length) return

    setStatus('submitting')
    setServerError(null)

    try {
      await api('/api/auth/reset', { method: 'POST', body: { token, password: form.password } })
      setStatus('done')
    } catch (err) {
      if (err.status === 422) setErrors(err.fields)
      else setServerError(err.message)

      setStatus('idle')
    }
  }

  if (status === 'done') {
    return (
      <section className="page narrow auth-page" data-test="reset-page">
        <h1>Password updated</h1>
        <div className="alert alert-success" role="status" data-test="reset-success">Your password has been changed. You can now sign in with your new password.</div>
        <Link to="/login" className="btn btn-block" data-test="reset-login">Sign in</Link>
      </section>
    )
  }

  return (
    <section className="page narrow auth-page" data-test="reset-page">
      <h1>Choose a new password</h1>
      {serverError && (
        <div className="alert alert-error" role="alert" data-test="reset-error">
          {serverError} <Link to="/forgot-password" data-test="reset-request-new">Request a new link</Link>
        </div>
      )}
      <form onSubmit={submit} noValidate data-test="reset-form">
        <Field id="reset-password" label="New password" error={errors.password} errorTest="reset-error-password" hint="At least 8 characters">
          <input type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} {...fieldProps('reset-password', 'reset-password', errors.password)} />
        </Field>
        <Field id="reset-confirm" label="Confirm new password" error={errors.confirm} errorTest="reset-error-confirm">
          <input type="password" autoComplete="new-password" value={form.confirm} onChange={(e) => setForm((f) => ({ ...f, confirm: e.target.value }))} {...fieldProps('reset-confirm', 'reset-confirm', errors.confirm)} />
        </Field>
        <button type="submit" className="btn btn-block" data-test="reset-submit" disabled={status === 'submitting' || !token}>{status === 'submitting' ? 'Saving…' : 'Update password'}</button>
      </form>
    </section>
  )
}
