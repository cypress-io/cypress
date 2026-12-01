import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api.js'
import { isValidEmail } from '../lib/geo.js'

function NewsletterForm () {
  const [email, setEmail] = useState('')
  const [state, setState] = useState({ status: 'idle', message: '' })

  const submit = async (e) => {
    e.preventDefault()

    if (!isValidEmail(email)) {
      setState({ status: 'error', message: 'Enter a valid email address' })

      return
    }

    setState({ status: 'submitting', message: '' })

    try {
      await api('/api/newsletter', { method: 'POST', body: { email: email.trim() } })
      setState({ status: 'success', message: 'Thanks! Check your inbox for a welcome email.' })
      setEmail('')
    } catch (err) {
      setState({ status: 'error', message: err.message })
    }
  }

  return (
    <form className="newsletter" data-test="newsletter-form" onSubmit={submit} noValidate>
      <label htmlFor="newsletter-email">Get trail reports and members-only offers</label>
      <div className="inline-form">
        <input id="newsletter-email" type="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} data-test="newsletter-email" aria-invalid={state.status === 'error' ? 'true' : undefined} aria-describedby="newsletter-status" />
        <button type="submit" className="btn" data-test="newsletter-submit" disabled={state.status === 'submitting'}>{state.status === 'submitting' ? 'Subscribing…' : 'Subscribe'}</button>
      </div>
      <p id="newsletter-status" aria-live="polite">
        {state.status === 'error' && <span className="field-error" data-test="newsletter-error">{state.message}</span>}
        {state.status === 'success' && <span className="field-success" data-test="newsletter-success">{state.message}</span>}
      </p>
    </form>
  )
}

export function Footer () {
  return (
    <footer className="site-footer" data-test="footer">
      <div className="footer-inner">
        <div>
          <p className="footer-brand">Fernhill Outfitters</p>
          <p className="muted">Outdoor gear tested on real trails since 2009. Free standard shipping on orders over $100.</p>
        </div>
        <nav aria-label="Footer" className="footer-links">
          <Link to="/products" data-test="footer-products">Shop</Link>
          <Link to="/journal" data-test="footer-journal">Journal</Link>
          <Link to="/about" data-test="footer-about">About</Link>
          <Link to="/faq" data-test="footer-faq">FAQ</Link>
          <Link to="/contact" data-test="footer-contact">Contact</Link>
        </nav>
        <NewsletterForm />
      </div>
      <p className="footer-legal muted">© 2026 Fernhill Outfitters. All prices in US dollars unless you choose otherwise.</p>
    </footer>
  )
}
