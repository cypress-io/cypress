import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Field, fieldProps } from '../components/ui.jsx'
import { api } from '../lib/api.js'
import { isValidEmail } from '../lib/geo.js'
import { useTitle } from '../lib/hooks.js'

export function About () {
  useTitle('About us')

  return (
    <article className="page narrow article" data-test="about">
      <h1>About Fernhill Outfitters</h1>
      <p className="lead">We started in 2009 as a two-person repair shop in Portland, patching tents and resoling boots for local climbers.</p>
      <p>Today we design and curate gear for hikers, climbers and campers across North America. Everything we sell is tested by our guide team on real trips before it reaches the shop.</p>
      <h2>What we believe</h2>
      <ul data-test="about-values">
        <li>Gear should last. Every product is backed by our lifetime repair promise.</li>
        <li>Honest advice beats upselling. Our staff are paid the same whatever you buy.</li>
        <li>Wild places need care. We give 1% of revenue to trail stewardship groups.</li>
      </ul>
      <p><Link to="/contact" data-test="about-contact">Get in touch</Link> or <Link to="/journal">read the Journal</Link>.</p>
    </article>
  )
}

export const FAQS = [
  ['How long does shipping take?', 'Standard shipping takes 5–7 business days, express 2–3 business days and overnight arrives the next business day when you order before 2 pm Pacific.'],
  ['Is shipping free?', 'Standard shipping is free on orders over $100 after discounts. Express and overnight are always charged.'],
  ['What is your return policy?', 'Unused gear can be returned within 60 days for a full refund. Used gear is covered by our repair promise.'],
  ['Do you ship outside the US?', 'We currently ship to the United States and Canada.'],
  ['How do promo codes work?', 'Enter one code in your cart. Codes cannot be combined and expired codes are rejected.'],
  ['Can I change my order after placing it?', 'Contact us within one hour of ordering and we will do our best before it is packed.'],
  ['How do I care for a waterproof shell?', 'Wash it on a gentle cycle with technical wash, then tumble dry on low to reactivate the water repellency.'],
  ['What does the lifetime repair promise cover?', 'Seams, zips, buckles and fabric damage from normal use. Repairs are free; we only charge return shipping.'],
  ['How do I sign in with FernID?', 'Choose “Sign in with FernID” on the sign-in page and use the same email and password as your Fernhill account.'],
  ['How do I download my data?', 'Go to Account, then Your data, and choose Export my data to download a JSON file.'],
]

export function Faq () {
  useTitle('FAQ')

  const [open, setOpen] = useState(() => new Set())

  const toggle = (i) => setOpen((prev) => {
    const next = new Set(prev)

    if (next.has(i)) next.delete(i)
    else next.add(i)

    return next
  })

  return (
    <section className="page narrow" data-test="faq">
      <h1>Frequently asked questions</h1>
      <div className="accordion">
        {FAQS.map(([q, a], i) => {
          const id = i + 1
          const expanded = open.has(id)

          return (
            <div key={id} className="accordion-item" data-test="faq-item" data-id={id} data-open={String(expanded)}>
              <h2>
                <button type="button" id={`faq-q-${id}`} aria-expanded={expanded} aria-controls={`faq-a-${id}`} data-test="faq-question" onClick={() => toggle(id)}>
                  {q}<span aria-hidden="true">{expanded ? '−' : '+'}</span>
                </button>
              </h2>
              <div id={`faq-a-${id}`} role="region" aria-labelledby={`faq-q-${id}`} hidden={!expanded} data-test="faq-answer">
                <p>{a}</p>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

const TOPICS = [['order', 'Order support'], ['product', 'Product question'], ['returns', 'Returns and repairs'], ['other', 'Something else']]
const EMPTY = { name: '', email: '', topic: '', message: '' }

export function Contact () {
  useTitle('Contact us')

  const [form, setForm] = useState(EMPTY)
  const [errors, setErrors] = useState({})
  const [status, setStatus] = useState({ state: 'idle' })

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))

  const submit = async (e) => {
    e.preventDefault()

    const next = {}

    if (form.name.trim().length < 2) next.name = 'Enter your name'
    if (!isValidEmail(form.email)) next.email = 'Enter a valid email address'
    if (!form.topic) next.topic = 'Choose a topic'
    if (form.message.trim().length < 20) next.message = 'Tell us a little more (at least 20 characters)'

    setErrors(next)

    if (Object.keys(next).length) return

    setStatus({ state: 'submitting' })

    try {
      const { ticketId } = await api('/api/contact', { method: 'POST', body: { ...form, name: form.name.trim(), email: form.email.trim(), message: form.message.trim() } })

      setStatus({ state: 'sent', ticketId, name: form.name.trim().split(' ')[0] })
      setForm(EMPTY)
    } catch (err) {
      if (err.status === 422) {
        setErrors(err.fields)
        setStatus({ state: 'idle' })
      } else {
        setStatus({ state: 'error', message: err.message })
      }
    }
  }

  if (status.state === 'sent') {
    return (
      <section className="page narrow" data-test="contact">
        <h1>Contact us</h1>
        <div className="alert alert-success" role="status" data-test="contact-success">
          Thanks, {status.name}! We'll reply within 1 business day. Your reference is <strong data-test="contact-ticket">{status.ticketId}</strong>.
        </div>
        <button type="button" className="btn btn-ghost" data-test="contact-another" onClick={() => setStatus({ state: 'idle' })}>Send another message</button>
      </section>
    )
  }

  return (
    <section className="page narrow" data-test="contact">
      <h1>Contact us</h1>
      <p className="muted">Questions about an order, a product or a repair? We reply within one business day.</p>
      {status.state === 'error' && <p className="alert alert-error" role="alert" data-test="contact-error">{status.message}</p>}
      <form onSubmit={submit} noValidate data-test="contact-form">
        <Field id="contact-name" label="Name" error={errors.name} errorTest="contact-error-name">
          <input type="text" autoComplete="name" value={form.name} onChange={set('name')} {...fieldProps('contact-name', 'contact-name', errors.name)} />
        </Field>
        <Field id="contact-email" label="Email" error={errors.email} errorTest="contact-error-email">
          <input type="email" autoComplete="email" value={form.email} onChange={set('email')} {...fieldProps('contact-email', 'contact-email', errors.email)} />
        </Field>
        <Field id="contact-topic" label="Topic" error={errors.topic} errorTest="contact-error-topic">
          <select value={form.topic} onChange={set('topic')} {...fieldProps('contact-topic', 'contact-topic', errors.topic)}>
            <option value="">Choose a topic</option>
            {TOPICS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field id="contact-message" label="Message" error={errors.message} errorTest="contact-error-message" hint="At least 20 characters">
          <textarea rows={5} value={form.message} onChange={set('message')} {...fieldProps('contact-message', 'contact-message', errors.message)} />
        </Field>
        <button type="submit" className="btn" data-test="contact-submit" disabled={status.state === 'submitting'}>{status.state === 'submitting' ? 'Sending…' : 'Send message'}</button>
      </form>
    </section>
  )
}

export function NotFound () {
  useTitle('Page not found')

  return (
    <section className="page narrow state" data-test="not-found">
      <p className="eyebrow">Error 404</p>
      <h1>Page not found</h1>
      <p>The trail ends here. The page you're looking for doesn't exist or has moved.</p>
      <Link to="/" className="btn" data-test="not-found-home">Back to the shop</Link>
    </section>
  )
}
