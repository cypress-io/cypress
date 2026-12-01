import { useRef, useState } from 'react'
import { Field, fieldProps } from '../../components/ui.jsx'
import { api } from '../../lib/api.js'
import { isValidPhone } from '../../lib/geo.js'
import { useTitle } from '../../lib/hooks.js'
import { useAuth } from '../../state/auth.jsx'
import { useToasts } from '../../state/toasts.jsx'

export const BIO_MAX = 280

function Avatar () {
  const { user, setUser } = useAuth()
  const { push } = useToasts()
  const [status, setStatus] = useState({ state: 'idle', error: null })
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef(null)

  const upload = async (file) => {
    if (!file) return

    setStatus({ state: 'uploading', error: null })

    try {
      const { avatarUrl } = await api('/api/me/avatar', { method: 'POST', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' } })

      setUser({ ...user, avatarUrl })
      setStatus({ state: 'done', error: null })
      push('Profile photo updated')
    } catch (err) {
      setStatus({ state: 'error', error: err.message })
    } finally {
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  const onDrop = (e) => {
    e.preventDefault()
    setDragging(false)
    upload(e.dataTransfer?.files?.[0])
  }

  const initials = user.name.split(' ').map((p) => p[0]).join('').slice(0, 2)

  return (
    <section className="card-section" data-test="avatar" aria-labelledby="avatar-title">
      <h2 id="avatar-title">Profile photo</h2>
      <div className="avatar-row">
        {user.avatarUrl
          ? <img className="avatar-lg" src={user.avatarUrl} alt="Your profile photo" width="96" height="96" data-test="avatar-preview" />
          : <span className="avatar-lg" data-test="avatar-placeholder" aria-label="No profile photo yet">{initials}</span>}
        <div
          className={`dropzone ${dragging ? 'dragging' : ''}`}
          data-test="avatar-dropzone"
          data-dragover={String(dragging)}
          onDragEnter={(e) => { e.preventDefault(); setDragging(true) }}
          onDragOver={(e) => { e.preventDefault(); e.dataTransfer && (e.dataTransfer.dropEffect = 'copy') }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          <p><strong>Drag a photo here</strong> or choose a file</p>
          <label htmlFor="avatar-input" className="visually-hidden">Choose a profile photo</label>
          <input id="avatar-input" ref={inputRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={(e) => upload(e.target.files?.[0])} data-test="avatar-input" />
          <p className="muted small">PNG, JPEG, GIF or WebP, up to 2 MB.</p>
        </div>
      </div>
      <p aria-live="polite">
        {status.state === 'uploading' && <span data-test="avatar-uploading">Uploading…</span>}
        {status.state === 'error' && <span className="field-error" role="alert" data-test="avatar-error">{status.error}</span>}
      </p>
    </section>
  )
}

export function Profile () {
  useTitle('Profile')

  const { user, setUser } = useAuth()
  const { push } = useToasts()
  const saved = { name: user.name, phone: user.phone ?? '', bio: user.bio ?? '', newsletter: Boolean(user.newsletter) }
  const [form, setForm] = useState(saved)
  const [errors, setErrors] = useState({})
  const [saving, setSaving] = useState(false)
  const dirty = Object.keys(saved).some((key) => form[key] !== saved[key])

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))

  const discard = () => {
    setForm(saved)
    setErrors({})
  }

  const submit = async (e) => {
    e.preventDefault()

    const next = {}

    if (form.name.trim().length < 2) next.name = 'Enter your full name'
    if (form.phone.trim() && !isValidPhone(form.phone)) next.phone = 'Enter a phone number with at least 10 digits'
    if (form.bio.length > BIO_MAX) next.bio = `Keep your bio to ${BIO_MAX} characters or fewer`

    setErrors(next)

    if (Object.keys(next).length) return

    setSaving(true)

    try {
      const { user: updated } = await api('/api/me', { method: 'PUT', body: { ...form, name: form.name.trim(), phone: form.phone.trim() } })

      setUser(updated)
      push('Profile saved')
    } catch (err) {
      if (err.status === 422) setErrors(err.fields)
      else push(err.message, 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="stack">
      <Avatar />
      <form className="card-section" onSubmit={submit} noValidate data-test="profile-form">
        <h2>Profile</h2>
        <Field id="profile-name" label="Full name" error={errors.name} errorTest="profile-error-name">
          <input type="text" autoComplete="name" value={form.name} onChange={set('name')} {...fieldProps('profile-name', 'profile-name', errors.name)} />
        </Field>
        <Field id="profile-email" label="Email" hint="Contact support to change the email on your account.">
          <input type="email" value={user.email} readOnly {...fieldProps('profile-email', 'profile-email')} />
        </Field>
        <Field id="profile-phone" label="Phone" error={errors.phone} errorTest="profile-error-phone">
          <input type="tel" autoComplete="tel" value={form.phone} onChange={set('phone')} {...fieldProps('profile-phone', 'profile-phone', errors.phone)} />
        </Field>
        <Field id="profile-bio" label="Bio" error={errors.bio} errorTest="profile-error-bio">
          <textarea rows={3} value={form.bio} onChange={set('bio')} {...fieldProps('profile-bio', 'profile-bio', errors.bio)} />
        </Field>
        <p className={`counter ${form.bio.length > BIO_MAX ? 'over' : ''}`} data-test="profile-bio-count" aria-live="polite">{form.bio.length}/{BIO_MAX}</p>
        <label className="checkbox">
          <input type="checkbox" checked={form.newsletter} onChange={set('newsletter')} data-test="profile-newsletter" />
          Email me trail reports and members-only offers
        </label>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" data-test="profile-cancel" disabled={saving || !dirty} onClick={discard}>Discard changes</button>
          <button type="submit" className="btn" data-test="profile-save" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
        </div>
      </form>
    </div>
  )
}
