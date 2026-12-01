// Fernhill Outfitters server: the SPA + JSON API on --port, and the FernID
// identity provider on --sso-port (a different origin, reached as 127.0.0.1).
//
//   node server/index.mjs --port 5000 --sso-port 5001 [--dist /path/to/dist]
import express from 'express'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { db, reset, findProduct, findUser, findUserByEmail, publicUser, productSummary, productDetail, orderSummary, searchProducts, SORTS, quoteCart, resolvePromo, seedMore, stateCounts, statsFor, addReview, productStock } from './store.mjs'
import { NOW, DAY, CATEGORIES, SHIPPING_METHODS, slugify, round2 } from './seed.mjs'
import { productSvg, categorySvg, postSvg, heroSvg } from './images.mjs'
import { createSsoApp } from './sso.mjs'
import { parseCsv, toCsv } from './csv.mjs'
import { isValidEmail, isValidPhone, isValidRegion, isValidZip, COUNTRIES } from '../src/lib/geo.js'

const here = path.dirname(fileURLToPath(import.meta.url))

function parseArgs (argv) {
  const out = {}

  for (let i = 0; i < argv.length; i++) {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(argv[i])

    if (!m) continue

    out[m[1]] = m[2] ?? argv[++i]
  }

  return out
}

const args = parseArgs(process.argv.slice(2))
const PORT = Number(args.port ?? process.env.PORT ?? 4400)
const SSO_PORT = Number(args['sso-port'] ?? PORT + 1)
const DIST = path.resolve(args.dist ?? path.join(here, '..', 'dist'))
const APP_ORIGIN = `http://localhost:${PORT}`
const SSO_ORIGIN = `http://127.0.0.1:${SSO_PORT}`
const SECRET = 'fernhill-bench-session-secret'
const SESSION_COOKIE = 'fh_session'
const MAX_FAILED_LOGINS = 5
const AVATAR_MAX_BYTES = 2 * 1024 * 1024
const NOTIFICATION_LIMIT = 50

// Timestamps for records created at runtime continue from the seed's fixed
// "now", so new orders land at the end of the seeded history.
let resetAt = Date.now()
const storeNow = () => NOW + (Date.now() - resetAt)
const isoNow = () => new Date(storeNow()).toISOString()

function resetAll () {
  reset()
  resetAt = Date.now()
}

// ---------------------------------------------------------------------------
// Sessions: stateless signed cookies
// ---------------------------------------------------------------------------

const sign = (payload) => crypto.createHmac('sha256', SECRET).update(payload).digest('base64url')

function makeSessionValue (user) {
  const payload = Buffer.from(JSON.stringify({ uid: user.id, role: user.role })).toString('base64url')

  return `${payload}.${sign(payload)}`
}

function readSession (req) {
  const raw = parseCookies(req.headers.cookie)[SESSION_COOKIE]

  if (!raw) return null

  const [payload, mac] = raw.split('.')

  if (!payload || !mac) return null

  const expected = sign(payload)

  if (mac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null

  try {
    const { uid, role } = JSON.parse(Buffer.from(payload, 'base64url').toString())
    const user = findUser(uid)

    return user && user.role === role ? user : null
  } catch {
    return null
  }
}

function parseCookies (header = '') {
  const out = {}

  for (const part of header.split(';')) {
    const i = part.indexOf('=')

    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim())
  }

  return out
}

function setSessionCookie (res, user, remember) {
  const attrs = [`${SESSION_COOKIE}=${makeSessionValue(user)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax']

  if (remember) attrs.push(`Max-Age=${30 * 24 * 60 * 60}`)

  res.setHeader('Set-Cookie', attrs.join('; '))
}

const clearSessionCookie = (res) => res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`)

function requireUser (req, res, next) {
  const user = readSession(req)

  if (!user) return res.status(401).json({ error: 'Not signed in' })

  req.user = user
  next()
}

function requireAdmin (req, res, next) {
  requireUser(req, res, () => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' })

    next()
  })
}

// ---------------------------------------------------------------------------
// Email outbox
// ---------------------------------------------------------------------------

function sendEmail (to, subject, lines, links = []) {
  const email = {
    id: ++db.seq.email,
    to,
    subject,
    text: lines.join('\n'),
    links,
    sentAt: isoNow(),
  }

  db.outbox.push(email)

  return email
}

// ---------------------------------------------------------------------------
// Payments (test-mode tokenization)
// ---------------------------------------------------------------------------

const issuedTokens = new Map([
  ['tok_visa', { brand: 'Visa', last4: '4242' }],
  ['tok_decline', { brand: 'Visa', last4: '0002', decline: true }],
])

function luhn (digits) {
  let sum = 0

  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i])

    if (i % 2 === 1) {
      d *= 2
      if (d > 9) d -= 9
    }

    sum += d
  }

  return sum % 10 === 0
}

function cardBrand (digits) {
  if (/^4/.test(digits)) return 'Visa'
  if (/^(5[1-5]|2[2-7])/.test(digits)) return 'Mastercard'
  if (/^3[47]/.test(digits)) return 'American Express'
  if (/^6(011|5)/.test(digits)) return 'Discover'

  return 'Card'
}

// ---------------------------------------------------------------------------
// Address suggestions
// ---------------------------------------------------------------------------

const SUGGEST_STREETS = ['Alder Street', 'Birch Avenue', 'Cedar Lane', 'Douglas Fir Road', 'Elm Court', 'Foothill Boulevard', 'Granite Way', 'Hemlock Drive', 'Juniper Terrace', 'Larkspur Lane', 'Maple Avenue', 'Pinecrest Avenue', 'Ridgeview Drive', 'Spruce Street']
const SUGGEST_CITIES = [['Portland', 'OR', '97205'], ['Seattle', 'WA', '98101'], ['Denver', 'CO', '80202'], ['Boise', 'ID', '83702'], ['Bend', 'OR', '97701'], ['Missoula', 'MT', '59801'], ['Flagstaff', 'AZ', '86001'], ['Salt Lake City', 'UT', '84101'], ['Asheville', 'NC', '28801'], ['Burlington', 'VT', '05401']]
const SUGGESTIONS = [
  { id: 'addr-1428-alder', line1: '1428 Alder Street', city: 'Portland', state: 'OR', zip: '97205', country: 'US' },
  { id: 'addr-900-market', line1: '900 SW Market Street', city: 'Portland', state: 'OR', zip: '97201', country: 'US' },
  { id: 'addr-2210-larimer', line1: '2210 Larimer Street', city: 'Denver', state: 'CO', zip: '80205', country: 'US' },
  { id: 'addr-77-granville', line1: '77 Granville Street', city: 'Vancouver', state: 'BC', zip: 'V6C 1T2', country: 'CA' },
]

for (let i = 0; i < 70; i++) {
  const [city, state, zip] = SUGGEST_CITIES[(i * 3) % SUGGEST_CITIES.length]
  const line1 = `${100 + ((i * 7919) % 9800)} ${SUGGEST_STREETS[i % SUGGEST_STREETS.length]}`

  SUGGESTIONS.push({ id: `addr-${slugify(line1)}-${slugify(city)}`, line1, city, state, zip, country: 'US' })
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

const str = (v) => (typeof v === 'string' ? v.trim() : '')

function validateAddress (a = {}) {
  const fields = {}
  const country = str(a.country) || 'US'

  if (str(a.name).length < 2) fields.name = 'Enter the recipient\'s full name'
  if (!str(a.line1)) fields.address1 = 'Enter a street address'
  if (!str(a.city)) fields.city = 'Enter a city'
  if (!COUNTRIES.some((c) => c.code === country)) fields.country = 'Choose a country'
  else if (!isValidRegion(country, a.state)) fields.state = country === 'CA' ? 'Choose a province' : 'Choose a state'
  if (!isValidZip(country, a.zip)) fields.zip = country === 'CA' ? 'Enter a valid postal code' : 'Enter a valid ZIP code'

  return fields
}

// ---------------------------------------------------------------------------
// The app
// ---------------------------------------------------------------------------

const app = express()
app.disable('x-powered-by')
app.set('etag', false)

const json = express.json({ limit: '1mb' })
const api = express.Router()

api.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store')
  next()
})

api.get('/health', (req, res) => res.json({ ok: true, port: PORT, ssoPort: SSO_PORT }))
api.get('/config', (req, res) => res.json({ ssoOrigin: SSO_ORIGIN }))

// Auth ------------------------------------------------------------------------

api.post('/auth/login', json, (req, res) => {
  const email = str(req.body?.email).toLowerCase()
  const password = typeof req.body?.password === 'string' ? req.body.password : ''

  if (!email || !password) return res.status(400).json({ error: 'Email and password are required' })

  const user = findUserByEmail(email)

  if (user && db.locked.has(user.email)) {
    return res.status(423).json({ error: 'Too many failed sign-in attempts. This account is locked. Reset your password to unlock it.' })
  }

  if (!user || user.password !== password) {
    if (user) {
      const count = (db.failedLogins.get(user.email) ?? 0) + 1
      db.failedLogins.set(user.email, count)

      if (count >= MAX_FAILED_LOGINS) {
        db.locked.add(user.email)

        return res.status(423).json({ error: 'Too many failed sign-in attempts. This account is locked. Reset your password to unlock it.' })
      }
    }

    return res.status(401).json({ error: 'Incorrect email or password.' })
  }

  db.failedLogins.delete(user.email)
  setSessionCookie(res, user, Boolean(req.body?.remember))
  res.json({ user: publicUser(user) })
})

api.post('/auth/logout', (req, res) => {
  clearSessionCookie(res)
  res.status(204).end()
})

api.get('/auth/me', requireUser, (req, res) => res.json({ user: publicUser(req.user) }))

api.post('/auth/sso', json, (req, res) => {
  const code = str(req.body?.code)
  const grant = db.ssoCodes.get(code)

  db.ssoCodes.delete(code)

  if (!grant || grant.expiresAt < Date.now()) return res.status(400).json({ error: 'This sign-in link has expired. Please try again.' })

  const user = findUser(grant.userId)

  setSessionCookie(res, user, true)
  res.json({ user: publicUser(user) })
})

api.post('/auth/forgot', json, (req, res) => {
  const user = findUserByEmail(req.body?.email)

  if (user) {
    const token = crypto.randomBytes(20).toString('hex')
    db.resetTokens.set(token, { userId: user.id, expiresAt: Date.now() + 60 * 60 * 1000, used: false })

    const origin = `http://${req.headers.host ?? `localhost:${PORT}`}`
    const link = `${origin}/reset-password?token=${token}`

    sendEmail(user.email, 'Reset your Fernhill password', [
      `Hi ${user.name.split(' ')[0]},`,
      '',
      'We received a request to reset the password for your Fernhill Outfitters account.',
      `Choose a new password here: ${link}`,
      '',
      'This link expires in 1 hour. If you did not ask for this, you can ignore this email.',
    ], [link])
  }

  res.status(202).json({ ok: true })
})

api.post('/auth/reset', json, (req, res) => {
  const token = str(req.body?.token)
  const password = typeof req.body?.password === 'string' ? req.body.password : ''
  const grant = db.resetTokens.get(token)

  if (!grant || grant.used || grant.expiresAt < Date.now()) {
    return res.status(400).json({ error: 'This reset link is invalid or has already been used.' })
  }

  if (password.length < 8) return res.status(422).json({ error: 'Choose a stronger password', fields: { password: 'Use at least 8 characters' } })

  const user = findUser(grant.userId)

  grant.used = true
  user.password = password
  db.locked.delete(user.email)
  db.failedLogins.delete(user.email)
  res.json({ ok: true })
})

// Catalog ---------------------------------------------------------------------

const toList = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]).flatMap((x) => String(x).split(',')).map((x) => x.trim()).filter(Boolean)
const toNum = (v) => (v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null)

api.get('/products', (req, res) => {
  const categories = toList(req.query.category).filter((c) => CATEGORIES.includes(c))
  const ids = toList(req.query.ids).map(Number).filter(Number.isInteger)
  const sort = SORTS.includes(req.query.sort) ? req.query.sort : 'relevance'
  const page = Math.max(1, Math.floor(Number(req.query.page) || 1))
  const pageSize = Math.max(1, Math.min(100, Math.floor(Number(req.query.pageSize) || 24)))
  const list = searchProducts({
    q: typeof req.query.q === 'string' ? req.query.q : '',
    categories,
    minPrice: toNum(req.query.minPrice),
    maxPrice: toNum(req.query.maxPrice),
    sort,
    ids,
  })
  const total = list.length
  const items = list.slice((page - 1) * pageSize, page * pageSize).map(productSummary)

  res.json({ items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)), sort, facets: list.facets ?? null })
})

api.get('/products/:id', (req, res) => {
  const p = findProduct(req.params.id)

  if (!p) return res.status(404).json({ error: 'Product not found' })

  res.json(productDetail(p))
})

const REVIEW_SORTS = {
  newest: (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id,
  oldest: (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id,
  highest: (a, b) => b.rating - a.rating || b.createdAt.localeCompare(a.createdAt) || b.id - a.id,
  lowest: (a, b) => a.rating - b.rating || b.createdAt.localeCompare(a.createdAt) || b.id - a.id,
}

api.get('/products/:id/reviews', (req, res) => {
  const p = findProduct(req.params.id)

  if (!p) return res.status(404).json({ error: 'Product not found' })

  const sort = REVIEW_SORTS[req.query.sort] ? req.query.sort : 'newest'
  const pageSize = 10
  const list = db.reviews.filter((r) => r.productId === p.id).sort(REVIEW_SORTS[sort])
  const totalPages = Math.max(1, Math.ceil(list.length / pageSize))
  const page = Math.min(totalPages, Math.max(1, Math.floor(Number(req.query.page) || 1)))
  const stats = statsFor(p.id)

  res.json({ items: list.slice((page - 1) * pageSize, page * pageSize), total: list.length, page, pageSize, totalPages, sort, average: stats.rating, histogram: stats.histogram })
})

api.post('/products/:id/reviews', requireUser, json, (req, res) => {
  const p = findProduct(req.params.id)

  if (!p) return res.status(404).json({ error: 'Product not found' })

  const rating = Number(req.body?.rating)
  const title = str(req.body?.title)
  const body = str(req.body?.body)
  const fields = {}

  if (!Number.isInteger(rating) || rating < 1 || rating > 5) fields.rating = 'Choose a rating from 1 to 5 stars'
  if (title.length < 3) fields.title = 'Give your review a title'
  else if (title.length > 80) fields.title = 'Keep the title under 80 characters'
  if (body.length < 20) fields.body = 'Tell us a bit more (at least 20 characters)'
  else if (body.length > 2000) fields.body = 'Keep your review under 2,000 characters'

  if (Object.keys(fields).length) return res.status(422).json({ error: 'Please fix the highlighted fields', fields })

  const [first, ...rest] = req.user.name.split(' ')
  const review = {
    id: ++db.seq.review,
    productId: p.id,
    author: `${first} ${(rest.at(-1) ?? '')[0] ?? ''}.`,
    rating,
    title,
    body,
    verified: db.orders.some((o) => o.userId === req.user.id && o.items.some((i) => i.productId === p.id)),
    createdAt: isoNow(),
  }

  addReview(review)
  res.status(201).json({ review, ...statsFor(p.id) })
})

api.get('/featured', (req, res) => res.json({ items: db.featured.map((id) => productSummary(findProduct(id))) }))

api.get('/categories', (req, res) => {
  res.json({
    items: CATEGORIES.map((name) => ({
      name,
      slug: slugify(name),
      count: db.products.filter((p) => p.category === name).length,
      image: `/images/categories/${slugify(name)}.svg`,
    })),
  })
})

// Cart and checkout ---------------------------------------------------------------

api.post('/cart/quote', json, (req, res) => res.json(quoteCart(req.body ?? {})))

api.post('/cart/promo', json, (req, res) => {
  const result = resolvePromo(req.body?.code)

  if (!result.promo) return res.status(result.status).json({ error: result.error })

  const { code, kind, value, description } = result.promo

  res.json({ code, kind, value, description })
})

api.get('/shipping/rates', (req, res) => {
  const subtotal = Number(req.query.subtotal) || 0

  res.json({
    rates: SHIPPING_METHODS.map((m) => ({
      id: m.id,
      label: m.label,
      description: m.description,
      price: m.freeOver && subtotal > m.freeOver ? 0 : m.price,
    })),
  })
})

api.get('/address/suggest', (req, res) => {
  const q = str(req.query.q).toLowerCase()

  if (q.length < 3) return res.json({ suggestions: [] })

  const suggestions = SUGGESTIONS.filter((s) => `${s.line1} ${s.city}`.toLowerCase().includes(q)).slice(0, 5)

  res.json({ suggestions })
})

api.post('/payments/tokenize', json, (req, res) => {
  const digits = String(req.body?.number ?? '').replace(/[\s-]/g, '')
  const exp = /^(\d{2})\s*\/\s*(\d{2})$/.exec(str(req.body?.expiry))
  const cvc = str(req.body?.cvc)
  const name = str(req.body?.name)
  const fields = {}

  if (!/^\d{12,19}$/.test(digits) || !luhn(digits)) fields.number = 'Your card number is invalid'

  if (!exp || Number(exp[1]) < 1 || Number(exp[1]) > 12) fields.expiry = 'Enter the expiry date as MM/YY'
  else if (new Date(Date.UTC(2000 + Number(exp[2]), Number(exp[1]), 1)).getTime() <= Date.now()) fields.expiry = 'Your card has expired'

  if (!/^\d{3,4}$/.test(cvc)) fields.cvc = 'Enter the 3 or 4 digit security code'
  if (name.length < 2) fields.name = 'Enter the name on the card'

  if (Object.keys(fields).length) return res.status(422).json({ error: 'Check your card details', fields })

  const brand = cardBrand(digits)
  const last4 = digits.slice(-4)
  let token = `tok_${slugify(brand).replace(/-/g, '')}_${last4}`

  if (digits === '4242424242424242') token = 'tok_visa'
  if (digits === '4000000000000002') token = 'tok_decline'

  issuedTokens.set(token, { brand, last4, decline: token === 'tok_decline' })
  res.json({ token, brand, last4 })
})

api.post('/orders', requireUser, json, (req, res) => {
  const body = req.body ?? {}
  const quote = quoteCart({ lines: body.lines, promoCode: body.promoCode, shippingMethod: body.shippingMethod })
  const a = body.shippingAddress ?? {}
  const fields = validateAddress({ name: a.name, line1: a.address1 ?? a.line1, city: a.city, state: a.state, zip: a.zip, country: a.country })

  if (!isValidEmail(a.email)) fields.email = 'Enter a valid email address'
  if (!isValidPhone(a.phone)) fields.phone = 'Enter a phone number with at least 10 digits'
  if (!SHIPPING_METHODS.some((m) => m.id === body.shippingMethod)) fields.shippingMethod = 'Choose a delivery method'
  if (!quote.lines.length) fields.lines = 'Your cart is empty'

  const payment = issuedTokens.get(str(body.paymentToken))

  if (!payment) fields.paymentToken = 'Enter your card details'
  if (Object.keys(fields).length) return res.status(422).json({ error: 'Please check your order details', fields })

  if (payment.decline) return res.status(402).json({ error: 'Card declined' })

  const unavailable = quote.lines.filter((l) => !l.available)

  if (unavailable.length) {
    return res.status(409).json({ error: 'Some items are no longer available in the quantity requested', lines: unavailable.map((l) => ({ productId: l.productId, variantId: l.variantId, stock: l.stock ?? 0 })) })
  }

  for (const line of quote.lines) {
    findProduct(line.productId).variants.find((v) => v.id === line.variantId).stock -= line.qty
  }

  const order = {
    id: ++db.seq.order,
    userId: req.user.id,
    customerName: req.user.name,
    email: str(a.email),
    status: 'pending',
    createdAt: isoNow(),
    items: quote.lines.map(({ productId, variantId, name, sku, options, price, qty, image }) => ({ productId, variantId, name, sku, options, price, qty, image })),
    promoCode: quote.promo?.code ?? null,
    shippingMethod: quote.shippingMethod,
    shippingAddress: { name: str(a.name), line1: str(a.address1 ?? a.line1), line2: str(a.address2 ?? a.line2), city: str(a.city), state: str(a.state).toUpperCase(), zip: str(a.zip), country: str(a.country) || 'US', phone: str(a.phone) },
    payment: { brand: payment.brand, last4: payment.last4 },
    subtotal: quote.subtotal,
    discount: quote.discount,
    shipping: quote.shipping,
    total: quote.total,
  }

  db.orders.push(order)
  sendEmail(order.email, `Your Fernhill order #${order.id} is confirmed`, [
    `Thanks for your order, ${order.shippingAddress.name.split(' ')[0]}!`,
    '',
    ...order.items.map((i) => `${i.qty} x ${i.name} (${i.sku}) $${(i.price * i.qty).toFixed(2)}`),
    '',
    `Total: $${order.total.toFixed(2)}`,
  ], [`http://${req.headers.host}/orders/${order.id}/confirmation`])
  res.status(201).json(order)
})

api.get('/orders/:id', requireUser, (req, res) => {
  const order = db.orders.find((o) => o.id === Number(req.params.id))

  if (!order || (order.userId !== req.user.id && req.user.role !== 'admin')) return res.status(404).json({ error: 'Order not found' })

  res.json(order)
})

// Account ----------------------------------------------------------------------

api.get('/me', requireUser, (req, res) => res.json({ user: publicUser(req.user) }))

api.put('/me', requireUser, json, (req, res) => {
  const name = str(req.body?.name)
  const phone = str(req.body?.phone)
  const bio = typeof req.body?.bio === 'string' ? req.body.bio : ''
  const fields = {}

  if (name.length < 2) fields.name = 'Enter your full name'
  else if (name.length > 80) fields.name = 'Keep your name under 80 characters'
  if (phone && !isValidPhone(phone)) fields.phone = 'Enter a phone number with at least 10 digits'
  if (bio.length > 280) fields.bio = 'Keep your bio to 280 characters or fewer'

  if (Object.keys(fields).length) return res.status(422).json({ error: 'Please fix the highlighted fields', fields })

  Object.assign(req.user, { name, phone, bio, newsletter: Boolean(req.body?.newsletter) })

  if (req.user.newsletter) db.newsletter.add(req.user.email)
  else db.newsletter.delete(req.user.email)

  res.json({ user: publicUser(req.user) })
})

const IMAGE_SIGNATURES = {
  'image/png': (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47,
  'image/jpeg': (b) => b.length > 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF,
  'image/gif': (b) => b.length > 6 && b.subarray(0, 4).toString('ascii') === 'GIF8',
  'image/webp': (b) => b.length > 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP',
}

api.post('/me/avatar', requireUser, express.raw({ type: () => true, limit: '20mb' }), (req, res) => {
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
  const type = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()

  if (body.length > AVATAR_MAX_BYTES) return res.status(413).json({ error: 'Images must be 2 MB or smaller' })
  if (!IMAGE_SIGNATURES[type] || !IMAGE_SIGNATURES[type](body)) {
    return res.status(415).json({ error: 'Choose a PNG, JPEG, GIF or WebP image' })
  }

  db.avatars.set(req.user.id, { type, body })
  req.user.avatarUrl = `/api/avatars/${req.user.id}?v=${db.avatars.size}-${body.length}`
  res.json({ avatarUrl: req.user.avatarUrl, size: body.length, type })
})

api.get('/avatars/:userId', (req, res) => {
  const avatar = db.avatars.get(Number(req.params.userId))

  if (!avatar) return res.status(404).json({ error: 'No avatar' })

  res.type(avatar.type).send(avatar.body)
})

const userAddresses = (user) => db.addresses.filter((a) => a.userId === user.id).map(({ userId, ...a }) => a)

api.get('/me/addresses', requireUser, (req, res) => res.json({ items: userAddresses(req.user) }))

api.delete('/me/addresses/:id', requireUser, (req, res) => {
  const i = db.addresses.findIndex((a) => a.id === Number(req.params.id) && a.userId === req.user.id)

  if (i < 0) return res.status(404).json({ error: 'Address not found' })

  const [removed] = db.addresses.splice(i, 1)

  if (removed.isDefault) {
    const next = db.addresses.find((a) => a.userId === req.user.id)

    if (next) next.isDefault = true
  }

  res.status(204).end()
})

api.post('/me/addresses/:id/default', requireUser, (req, res) => {
  const target = db.addresses.find((a) => a.id === Number(req.params.id) && a.userId === req.user.id)

  if (!target) return res.status(404).json({ error: 'Address not found' })

  for (const a of db.addresses) {
    if (a.userId === req.user.id) a.isDefault = a === target
  }

  res.json({ items: userAddresses(req.user) })
})

const CSV_COLUMNS = ['label', 'name', 'line1', 'line2', 'city', 'state', 'zip', 'country', 'phone']

api.post('/me/addresses/import', requireUser, express.text({ type: () => true, limit: '1mb' }), (req, res) => {
  const type = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()

  if (type !== 'text/csv') return res.status(415).json({ error: 'Upload a CSV file (text/csv)' })

  const rows = parseCsv(typeof req.body === 'string' ? req.body : '')
  const header = (rows.shift()?.cells ?? []).map((h) => h.trim().toLowerCase())
  const missing = ['name', 'line1', 'city', 'state', 'zip'].filter((c) => !header.includes(c))

  if (missing.length) {
    return res.status(422).json({ error: `The CSV header is missing: ${missing.join(', ')}`, imported: 0, errors: [{ line: 1, message: `Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}` }] })
  }

  const errors = []
  let imported = 0
  const hasAddresses = db.addresses.some((a) => a.userId === req.user.id)

  for (const row of rows) {
    if (row.cells.every((c) => !c.trim())) continue

    const rec = Object.fromEntries(CSV_COLUMNS.map((c) => [c, (row.cells[header.indexOf(c)] ?? '').trim()]))
    const country = (rec.country || 'US').toUpperCase()
    let message = null

    if (!rec.name) message = 'Missing name'
    else if (!rec.line1) message = 'Missing street address'
    else if (!rec.city) message = 'Missing city'
    else if (!COUNTRIES.some((c) => c.code === country)) message = `Unsupported country "${rec.country}"`
    else if (!isValidRegion(country, rec.state)) message = `Unknown state "${rec.state}"`
    else if (!isValidZip(country, rec.zip)) message = `Invalid ZIP code "${rec.zip}"`

    if (message) {
      errors.push({ line: row.line, message })
      continue
    }

    db.addresses.push({
      id: ++db.seq.address,
      userId: req.user.id,
      label: rec.label || 'Imported',
      name: rec.name,
      line1: rec.line1,
      line2: rec.line2,
      city: rec.city,
      state: rec.state.toUpperCase(),
      zip: rec.zip,
      country,
      phone: rec.phone,
      isDefault: !hasAddresses && imported === 0,
    })
    imported++
  }

  res.json({ imported, errors, items: userAddresses(req.user) })
})

api.get('/me/orders', requireUser, (req, res) => {
  res.json({ items: db.orders.filter((o) => o.userId === req.user.id).sort((a, b) => b.id - a.id).map(orderSummary) })
})

api.get('/me/export.json', requireUser, (req, res) => {
  const data = {
    exportedAt: isoNow(),
    user: publicUser(req.user),
    addresses: userAddresses(req.user),
    orders: db.orders.filter((o) => o.userId === req.user.id).sort((a, b) => b.id - a.id),
    notifications: db.notifications.filter((n) => n.userId === req.user.id),
  }

  res.setHeader('Content-Disposition', `attachment; filename="fernhill-export-${req.user.id}.json"`)
  res.type('application/json').send(JSON.stringify(data, null, 2))
})

api.get('/me/orders.csv', requireUser, (req, res) => {
  const orders = db.orders.filter((o) => o.userId === req.user.id).sort((a, b) => b.id - a.id)
  const csv = toCsv(['order_id', 'date', 'status', 'items', 'subtotal', 'discount', 'shipping', 'total'], orders.map((o) => [
    o.id, o.createdAt.slice(0, 10), o.status, o.items.reduce((n, i) => n + i.qty, 0), o.subtotal.toFixed(2), o.discount.toFixed(2), o.shipping.toFixed(2), o.total.toFixed(2),
  ]))

  res.setHeader('Content-Disposition', `attachment; filename="fernhill-orders-${req.user.id}.csv"`)
  res.type('text/csv').send(csv)
})

// Notifications ------------------------------------------------------------------

const userNotifications = (user) => db.notifications.filter((n) => n.userId === user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id)

api.get('/notifications', requireUser, (req, res) => {
  const items = userNotifications(req.user).slice(0, NOTIFICATION_LIMIT).map(({ userId, ...n }) => n)

  res.json({ items, unread: items.filter((n) => !n.read).length })
})

api.post('/notifications/read-all', requireUser, (req, res) => {
  for (const n of userNotifications(req.user)) n.read = true

  res.json({ unread: 0 })
})

api.post('/notifications/:id/read', requireUser, (req, res) => {
  const n = db.notifications.find((x) => x.id === Number(req.params.id) && x.userId === req.user.id)

  if (!n) return res.status(404).json({ error: 'Notification not found' })

  n.read = true

  const { userId, ...item } = n

  res.json({ item, unread: userNotifications(req.user).filter((x) => !x.read).length })
})

// Content ------------------------------------------------------------------------

api.get('/posts', (req, res) => {
  const limit = Math.max(1, Math.min(50, Math.floor(Number(req.query.limit) || 20)))
  const sorted = db.posts.slice().sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.id - a.id)
  let start = 0

  if (req.query.cursor) {
    const idx = sorted.findIndex((p) => String(p.id) === String(req.query.cursor))

    if (idx < 0) return res.status(400).json({ error: 'Invalid cursor' })

    start = idx + 1
  }

  const items = sorted.slice(start, start + limit).map(({ body, ...p }) => p)
  const more = start + limit < sorted.length

  res.json({ items, nextCursor: more ? String(items.at(-1).id) : null, total: sorted.length })
})

api.get('/posts/:id', (req, res) => {
  const post = db.posts.find((p) => p.id === Number(req.params.id))

  if (!post) return res.status(404).json({ error: 'Post not found' })

  res.json(post)
})

const CONTACT_TOPICS = ['order', 'product', 'returns', 'other']

api.post('/contact', json, (req, res) => {
  const name = str(req.body?.name)
  const email = str(req.body?.email)
  const topic = str(req.body?.topic)
  const message = str(req.body?.message)
  const fields = {}

  if (name.length < 2) fields.name = 'Enter your name'
  if (!isValidEmail(email)) fields.email = 'Enter a valid email address'
  if (!CONTACT_TOPICS.includes(topic)) fields.topic = 'Choose a topic'
  if (message.length < 20) fields.message = 'Tell us a little more (at least 20 characters)'

  if (Object.keys(fields).length) return res.status(422).json({ error: 'Please fix the highlighted fields', fields })

  const ticketId = `FH-${10000 + ++db.seq.contact}`

  db.contacts.push({ ticketId, name, email, topic, message, createdAt: isoNow() })
  sendEmail(email, `We received your message [${ticketId}]`, [`Hi ${name.split(' ')[0]},`, '', 'Thanks for getting in touch. A member of our team will reply within one business day.', '', `Your reference is ${ticketId}.`])
  res.status(201).json({ ticketId })
})

api.post('/newsletter', json, (req, res) => {
  const email = str(req.body?.email).toLowerCase()

  if (!isValidEmail(email)) return res.status(422).json({ error: 'Enter a valid email address' })
  if (db.newsletter.has(email)) return res.status(409).json({ error: 'You\'re already subscribed.' })

  db.newsletter.add(email)
  sendEmail(email, 'Welcome to the Fernhill Field Notes', ['Thanks for subscribing! Expect trail reports, gear care tips and members-only offers twice a month.'])
  res.status(201).json({ email, subscribed: true })
})

// Admin --------------------------------------------------------------------------

const RANGES = { '7d': 7, '30d': 30, '90d': 90 }
const ORDER_STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled']

api.get('/admin/stats', requireAdmin, (req, res) => {
  const range = req.query.range ?? '30d'
  const days = RANGES[range]

  if (!days) return res.status(400).json({ error: 'range must be one of 7d, 30d, 90d' })

  // Whole UTC days, ending with today: 7d is today and the 6 days before it.
  // Day boundaries keep the numbers stable while the store clock runs on.
  const end = Math.floor(storeNow() / DAY) * DAY + DAY
  const start = end - days * DAY
  const prevStart = start - days * DAY
  const within = (from, to) => db.orders.filter((o) => {
    const t = Date.parse(o.createdAt)

    return t >= from && t < to && o.status !== 'cancelled'
  })
  const summarize = (list) => {
    const revenue = round2(list.reduce((s, o) => s + o.total, 0))

    return { revenue, orders: list.length, averageOrderValue: list.length ? round2(revenue / list.length) : 0, customers: new Set(list.map((o) => o.userId)).size }
  }
  const current = within(start, end)
  const series = Array.from({ length: days }, (_, i) => {
    const from = start + i * DAY
    const bucket = current.filter((o) => {
      const t = Date.parse(o.createdAt)

      return t >= from && t < from + DAY
    })

    return { date: new Date(from).toISOString().slice(0, 10), revenue: round2(bucket.reduce((s, o) => s + o.total, 0)), orders: bucket.length }
  })
  const statusCounts = Object.fromEntries(ORDER_STATUSES.map((s) => [s, db.orders.filter((o) => o.status === s).length]))

  res.json({ range, from: new Date(start).toISOString(), to: new Date(end - 1).toISOString(), ...summarize(current), previous: summarize(within(prevStart, start)), series, statusCounts })
})

function filterAdminOrders (query) {
  const status = ORDER_STATUSES.includes(query.status) ? query.status : null
  const q = str(query.q).toLowerCase()

  return db.orders
    .filter((o) => !status || o.status === status)
    .filter((o) => !q || String(o.id).includes(q) || o.customerName.toLowerCase().includes(q) || o.email.toLowerCase().includes(q))
    .sort((a, b) => b.id - a.id)
}

api.get('/admin/orders', requireAdmin, (req, res) => {
  const items = filterAdminOrders(req.query).map(orderSummary)

  res.json({ items, total: items.length })
})

api.get('/admin/orders.csv', requireAdmin, (req, res) => {
  const status = ORDER_STATUSES.includes(req.query.status) ? req.query.status : 'all'
  const csv = toCsv(['order_id', 'date', 'customer', 'email', 'status', 'items', 'total'], filterAdminOrders(req.query).map((o) => [
    o.id, o.createdAt.slice(0, 10), o.customerName, o.email, o.status, o.items.reduce((n, i) => n + i.qty, 0), o.total.toFixed(2),
  ]))

  res.setHeader('Content-Disposition', `attachment; filename="fernhill-admin-orders-${status}.csv"`)
  res.type('text/csv').send(csv)
})

api.patch('/admin/orders/bulk', requireAdmin, json, (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : []
  const status = req.body?.status

  if (!ORDER_STATUSES.includes(status)) return res.status(422).json({ error: 'Choose a valid status' })
  if (!ids.length) return res.status(422).json({ error: 'Select at least one order' })

  const updated = db.orders.filter((o) => ids.includes(o.id))

  for (const o of updated) o.status = status

  res.json({ updated: updated.length, items: updated.map(orderSummary) })
})

api.patch('/admin/orders/:id', requireAdmin, json, (req, res) => {
  const order = db.orders.find((o) => o.id === Number(req.params.id))

  if (!order) return res.status(404).json({ error: 'Order not found' })
  if (!ORDER_STATUSES.includes(req.body?.status)) return res.status(422).json({ error: 'Choose a valid status' })

  order.status = req.body.status
  res.json(orderSummary(order))
})

const adminProduct = (p) => ({ ...productSummary(p), stock: productStock(p), variantCount: p.variants.length })

api.get('/admin/products', requireAdmin, (req, res) => {
  const q = str(req.query.q).toLowerCase()
  const pageSize = Math.max(1, Math.min(100, Math.floor(Number(req.query.pageSize) || 50)))
  const list = db.products.filter((p) => !q || p.name.toLowerCase().includes(q) || String(p.id) === q).sort((a, b) => b.id - a.id)
  const totalPages = Math.max(1, Math.ceil(list.length / pageSize))
  const page = Math.min(totalPages, Math.max(1, Math.floor(Number(req.query.page) || 1)))

  res.json({ items: list.slice((page - 1) * pageSize, page * pageSize).map(adminProduct), total: list.length, page, pageSize, totalPages })
})

function validatePrice (v) {
  const n = Number(v)

  return v !== '' && v !== null && Number.isFinite(n) && n >= 0.01 && n <= 9999.99 ? round2(n) : null
}

api.post('/admin/products', requireAdmin, json, (req, res) => {
  const name = str(req.body?.name)
  const category = str(req.body?.category)
  const price = validatePrice(req.body?.price)
  const stock = Number(req.body?.stock)
  const description = str(req.body?.description)
  const fields = {}

  if (name.length < 3) fields.name = 'Enter a product name (at least 3 characters)'
  else if (name.length > 80) fields.name = 'Keep the name under 80 characters'
  else if (db.products.some((p) => p.name.toLowerCase() === name.toLowerCase())) fields.name = 'A product with this name already exists'
  if (!CATEGORIES.includes(category)) fields.category = 'Choose a category'
  if (price === null) fields.price = 'Enter a price between 0.01 and 9999.99'
  if (!Number.isInteger(stock) || stock < 0 || stock > 100000) fields.stock = 'Enter a whole number of units'

  if (Object.keys(fields).length) return res.status(422).json({ error: 'Please fix the highlighted fields', fields })

  const id = ++db.seq.product
  const product = {
    id,
    name,
    slug: slugify(name),
    category,
    description: description || `${name}, new in the ${category.toLowerCase()} collection.`,
    options: [],
    variants: [{ id: `${id}-default`, sku: `FH-${String(id).padStart(4, '0')}`, options: {}, price, stock }],
    images: [`/images/products/${id}/1.svg`],
    createdAt: isoNow(),
    quality: 4,
  }

  db.products.push(product)
  res.status(201).json(adminProduct(product))
})

api.patch('/admin/products/:id', requireAdmin, json, (req, res) => {
  const p = findProduct(req.params.id)

  if (!p) return res.status(404).json({ error: 'Product not found' })

  if (req.body?.price !== undefined) {
    const price = validatePrice(req.body.price)

    if (price === null) return res.status(422).json({ error: 'Enter a price between 0.01 and 9999.99', fields: { price: 'Enter a price between 0.01 and 9999.99' } })

    for (const v of p.variants) v.price = price
  }

  if (req.body?.name !== undefined) {
    const name = str(req.body.name)

    if (name.length < 3) return res.status(422).json({ error: 'Enter a product name', fields: { name: 'Enter a product name (at least 3 characters)' } })

    p.name = name
    p.slug = slugify(name)
  }

  res.json(adminProduct(p))
})

api.delete('/admin/products/:id', requireAdmin, (req, res) => {
  const i = db.products.findIndex((p) => p.id === Number(req.params.id))

  if (i < 0) return res.status(404).json({ error: 'Product not found' })
  if (db.featured.includes(db.products[i].id)) return res.status(409).json({ error: 'Featured products can\'t be deleted. Remove it from the featured list first.' })

  db.products.splice(i, 1)
  res.status(204).end()
})

api.get('/admin/featured', requireAdmin, (req, res) => res.json({ ids: db.featured, items: db.featured.map((id) => productSummary(findProduct(id))) }))

api.put('/admin/featured', requireAdmin, json, (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : []

  if (ids.length !== 8 || new Set(ids).size !== 8 || !ids.every((id) => findProduct(id))) {
    return res.status(422).json({ error: 'Featured products must be exactly 8 different existing products' })
  }

  db.featured = ids
  res.json({ ids, items: ids.map((id) => productSummary(findProduct(id))) })
})

// Test-only API ----------------------------------------------------------------

api.post('/test/reset', (req, res) => {
  resetAll()
  res.json({ ok: true, state: stateCounts() })
})

api.post('/test/seed', json, (req, res) => {
  const added = seedMore(req.body ?? {})

  res.json({ added, state: stateCounts() })
})

api.get('/test/outbox', (req, res) => {
  const to = str(req.query.to).toLowerCase()
  const items = db.outbox.filter((e) => !to || e.to.toLowerCase() === to).slice().reverse()

  res.json({ items })
})

api.get('/test/state', (req, res) => res.json(stateCounts()))

api.post('/test/notifications', json, (req, res) => {
  const user = findUserByEmail(req.body?.to)

  if (!user) return res.status(404).json({ error: 'User not found' })

  const n = {
    id: ++db.seq.notification,
    userId: user.id,
    kind: str(req.body?.kind) || 'account',
    title: str(req.body?.title) || 'You have a new message',
    body: str(req.body?.body),
    link: str(req.body?.link) || null,
    read: false,
    createdAt: isoNow(),
  }

  db.notifications.push(n)

  const { userId, ...item } = n

  res.status(201).json(item)
})

api.use((req, res) => res.status(404).json({ error: `No API route for ${req.method} ${req.path}` }))

app.use('/api', api)

// Images ------------------------------------------------------------------------

const sendSvg = (res, svg) => res.type('image/svg+xml').setHeader('Cache-Control', 'public, max-age=3600').send(svg)

app.get('/images/products/:id/:n.svg', (req, res) => {
  const p = findProduct(req.params.id)
  const n = Number(req.params.n)

  if (!p || !(n >= 1 && n <= Math.max(1, p.images.length))) return res.status(404).end()

  sendSvg(res, productSvg(p, n))
})

app.get('/images/categories/:slug.svg', (req, res) => {
  const i = CATEGORIES.findIndex((c) => slugify(c) === req.params.slug)

  if (i < 0) return res.status(404).end()

  sendSvg(res, categorySvg(CATEGORIES[i], i))
})

app.get('/images/posts/:id.svg', (req, res) => {
  const post = db.posts.find((p) => p.id === Number(req.params.id))

  if (!post) return res.status(404).end()

  sendSvg(res, postSvg(post))
})

app.get('/images/hero.svg', (req, res) => sendSvg(res, heroSvg()))

// SPA -----------------------------------------------------------------------------

const indexPath = path.join(DIST, 'index.html')

if (!fs.existsSync(indexPath)) {
  process.stderr.write(`Fernhill: ${indexPath} not found. Run \`npm run build\` in app/ first, or pass --dist.\n`)
  process.exit(1)
}

const indexHtml = fs.readFileSync(indexPath, 'utf8').replace(
  '</head>',
  `<script>window.__FH_CONFIG__=${JSON.stringify({ ssoOrigin: SSO_ORIGIN })}</script></head>`,
)

app.use(express.static(DIST, {
  index: false,
  etag: false,
  setHeaders (res, filePath) {
    res.setHeader('Cache-Control', filePath.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache')
  },
}))

app.get('*', (req, res) => {
  if (path.extname(req.path)) return res.status(404).type('text/plain').send('Not found')

  res.type('html').setHeader('Cache-Control', 'no-cache')
  res.send(indexHtml)
})

app.use((err, req, res, next) => {
  if (err?.type === 'entity.too.large' || err?.status === 413) return res.status(413).json({ error: 'Images must be 2 MB or smaller' })
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON body' })

  process.stderr.write(`${err?.stack ?? err}\n`)
  res.status(500).json({ error: 'Something went wrong on our side' })
})

// Start -----------------------------------------------------------------------------

const ssoApp = createSsoApp({ appOrigin: APP_ORIGIN, findUserByEmail, issueCode (user) {
  const code = crypto.randomBytes(16).toString('hex')

  db.ssoCodes.set(code, { userId: user.id, expiresAt: Date.now() + 5 * 60 * 1000 })

  return code
}, isLocked: (user) => db.locked.has(user.email) })

const appServer = app.listen(PORT, () => {
  const ssoServer = ssoApp.listen(SSO_PORT, () => {
    process.stdout.write(`Fernhill Outfitters on ${APP_ORIGIN} (FernID ${SSO_ORIGIN}, dist ${DIST})\n`)
  })

  ssoServer.on('error', (err) => {
    process.stderr.write(`FernID could not listen on ${SSO_PORT}: ${err.message}\n`)
    process.exit(1)
  })
})

appServer.on('error', (err) => {
  process.stderr.write(`Fernhill could not listen on ${PORT}: ${err.message}\n`)
  process.exit(1)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => process.exit(0))
}
