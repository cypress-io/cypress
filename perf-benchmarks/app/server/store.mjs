// In-memory store around the deterministic seed, plus the read models the API
// returns. `reset()` swaps in a fresh seed; nothing else holds on to old data.
import { createSeed, makeRng, buildProduct, buildOrder, makeAddress, statusForAge, NOW, DAY, CATEGORIES, PROMO_CODES, priceOrder, SHIPPING_METHODS, round2 } from './seed.mjs'

export let db = createSeed()
let reviewStats = new Map()

export function reset () {
  db = createSeed()
  rebuildReviewStats()
}

function rebuildReviewStats () {
  reviewStats = new Map()

  for (const r of db.reviews) addReviewToStats(r)
}

function addReviewToStats (r) {
  let s = reviewStats.get(r.productId)

  if (!s) {
    s = { count: 0, sum: 0, histogram: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } }
    reviewStats.set(r.productId, s)
  }

  s.count++
  s.sum += r.rating
  s.histogram[r.rating]++
}

rebuildReviewStats()

export function statsFor (productId) {
  const s = reviewStats.get(productId)

  if (!s || !s.count) return { reviewCount: 0, rating: null, histogram: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } }

  return { reviewCount: s.count, rating: Math.round((s.sum / s.count) * 10) / 10, histogram: { ...s.histogram } }
}

export function addReview (review) {
  db.reviews.push(review)
  addReviewToStats(review)
}

// ---------------------------------------------------------------------------
// Read models
// ---------------------------------------------------------------------------

export const productPrice = (p) => Math.min(...p.variants.map((v) => v.price))
export const productStock = (p) => p.variants.reduce((sum, v) => sum + v.stock, 0)

export function productSummary (p) {
  const stats = statsFor(p.id)
  const defaultVariant = p.variants.find((v) => v.stock > 0) ?? p.variants[0]

  return {
    id: p.id,
    name: p.name,
    slug: p.slug,
    category: p.category,
    price: productPrice(p),
    priceVaries: new Set(p.variants.map((v) => v.price)).size > 1,
    rating: stats.rating,
    reviewCount: stats.reviewCount,
    inStock: productStock(p) > 0,
    image: p.images[0],
    defaultVariantId: defaultVariant.id,
    createdAt: p.createdAt,
  }
}

export function productDetail (p) {
  const stats = statsFor(p.id)

  return {
    ...productSummary(p),
    description: p.description,
    images: p.images,
    options: p.options,
    variants: p.variants.map((v) => ({ ...v, inStock: v.stock > 0 })),
    histogram: stats.histogram,
  }
}

export const findProduct = (id) => db.products.find((p) => p.id === Number(id))
export const findUser = (id) => db.users.find((u) => u.id === Number(id))
export const findUserByEmail = (email) => db.users.find((u) => u.email.toLowerCase() === String(email ?? '').trim().toLowerCase())

export function publicUser (u) {
  return { id: u.id, name: u.name, email: u.email, role: u.role, phone: u.phone, bio: u.bio, newsletter: u.newsletter, avatarUrl: u.avatarUrl, createdAt: u.createdAt }
}

export function orderSummary (o) {
  return {
    id: o.id,
    createdAt: o.createdAt,
    customerName: o.customerName,
    email: o.email,
    status: o.status,
    itemCount: o.items.reduce((n, i) => n + i.qty, 0),
    total: o.total,
  }
}

// Relevance: name starts with the query (3), a word in the name starts with it
// (2), the name contains it (1), the category or description contains it (0.5).
function relevance (p, q) {
  const name = p.name.toLowerCase()

  if (name.startsWith(q)) return 3
  if (name.split(' ').some((w) => w.startsWith(q))) return 2
  if (name.includes(q)) return 1
  if (p.category.toLowerCase().includes(q) || p.description.toLowerCase().includes(q)) return 0.5

  return 0
}

export const SORTS = ['relevance', 'price-asc', 'price-desc', 'rating', 'newest']

export function searchProducts ({ q = '', categories = [], minPrice, maxPrice, sort = 'relevance', ids }) {
  const query = q.trim().toLowerCase()
  let list = db.products.map((p) => ({ p, score: query ? relevance(p, query) : 0, price: productPrice(p) }))

  if (ids?.length) {
    const order = new Map(ids.map((id, i) => [id, i]))

    return list.filter((x) => order.has(x.p.id)).sort((a, b) => order.get(a.p.id) - order.get(b.p.id)).map((x) => x.p)
  }

  if (query) list = list.filter((x) => x.score > 0)
  if (minPrice != null) list = list.filter((x) => x.price >= minPrice)
  if (maxPrice != null) list = list.filter((x) => x.price <= maxPrice)

  const facetBase = list
  if (categories.length) list = list.filter((x) => categories.includes(x.p.category))

  const cmp = {
    'relevance': (a, b) => (b.score - a.score) || (a.p.id - b.p.id),
    'price-asc': (a, b) => (a.price - b.price) || (a.p.id - b.p.id),
    'price-desc': (a, b) => (b.price - a.price) || (a.p.id - b.p.id),
    'rating': (a, b) => {
      const ra = statsFor(a.p.id)
      const rb = statsFor(b.p.id)

      return ((rb.rating ?? -1) - (ra.rating ?? -1)) || (rb.reviewCount - ra.reviewCount) || (a.p.id - b.p.id)
    },
    'newest': (a, b) => (b.p.createdAt.localeCompare(a.p.createdAt)) || (b.p.id - a.p.id),
  }[sort] ?? ((a, b) => a.p.id - b.p.id)

  list.sort(cmp)

  const facets = Object.fromEntries(CATEGORIES.map((c) => [c, 0]))

  for (const x of facetBase) facets[x.p.category]++

  return Object.assign(list.map((x) => x.p), { facets })
}

// ---------------------------------------------------------------------------
// Cart pricing
// ---------------------------------------------------------------------------

export function resolvePromo (code) {
  const key = String(code ?? '').trim().toUpperCase()

  if (!key) return { status: 422, error: 'Enter a promo code' }

  const promo = PROMO_CODES[key]

  if (!promo) return { status: 404, error: 'Code not found' }
  if (promo.expired) return { status: 400, error: 'This code has expired' }

  return { status: 200, promo }
}

export function quoteCart ({ lines = [], promoCode, shippingMethod = 'standard' }) {
  const out = []
  const items = []

  for (const raw of Array.isArray(lines) ? lines : []) {
    const product = findProduct(raw?.productId)
    const variant = product?.variants.find((v) => v.id === raw?.variantId)
    const qty = Math.max(1, Math.min(10, Math.floor(Number(raw?.qty) || 1)))

    if (!product || !variant) {
      out.push({ productId: raw?.productId ?? null, variantId: raw?.variantId ?? null, qty, available: false, error: 'This item is no longer available' })
      continue
    }

    const line = {
      productId: product.id,
      variantId: variant.id,
      qty,
      name: product.name,
      sku: variant.sku,
      options: variant.options,
      image: product.images[0],
      price: variant.price,
      lineTotal: round2(variant.price * qty),
      stock: variant.stock,
      available: variant.stock >= qty,
    }

    out.push(line)
    items.push(line)
  }

  let promo = null
  let promoError = null

  if (promoCode) {
    const result = resolvePromo(promoCode)

    if (result.promo) promo = result.promo
    else promoError = result.error
  }

  const method = SHIPPING_METHODS.some((m) => m.id === shippingMethod) ? shippingMethod : 'standard'
  const totals = priceOrder(items, promo, method)

  return {
    lines: out,
    itemCount: items.reduce((n, l) => n + l.qty, 0),
    ...totals,
    shippingMethod: method,
    promo: promo ? { code: promo.code, kind: promo.kind, description: promo.description } : null,
    promoError,
  }
}

// ---------------------------------------------------------------------------
// Test-only seeding: deterministic extra records
// ---------------------------------------------------------------------------

export function seedMore ({ orders = 0, products = 0 } = {}) {
  db.seq.seedRound++

  const rng = makeRng(0xF3A7 + db.seq.seedRound)
  const usedNames = new Set(db.products.map((p) => p.name))
  const added = { orders: [], products: [] }

  for (let i = 0; i < Math.min(Number(products) || 0, 5000); i++) {
    const id = ++db.seq.product
    const p = buildProduct(id, rng, usedNames)
    p.createdAt = new Date(NOW - i * 60 * 1000).toISOString()
    db.products.push(p)
    added.products.push(id)
  }

  const shoppers = db.users.filter((u) => u.role === 'customer' && u.id > 3)

  for (let i = 0; i < Math.min(Number(orders) || 0, 5000); i++) {
    const id = ++db.seq.order
    const user = rng.pick(shoppers)
    const address = db.addresses.find((a) => a.userId === user.id && a.isDefault) ?? makeAddress(0, user.name, rng)
    const createdAtMs = NOW - rng.int(0, 30) * DAY - rng.int(0, DAY)
    const order = buildOrder(id, user, address, createdAtMs, statusForAge((NOW - createdAtMs) / DAY, rng), db.products.slice(0, 1000), rng)
    db.orders.push(order)
    added.orders.push(id)
  }

  return added
}

export function stateCounts () {
  return {
    users: db.users.length,
    products: db.products.length,
    orders: db.orders.length,
    reviews: db.reviews.length,
    posts: db.posts.length,
    addresses: db.addresses.length,
    notifications: db.notifications.length,
    outbox: db.outbox.length,
    contacts: db.contacts.length,
    newsletter: db.newsletter.size,
    featured: db.featured.slice(),
    lockedAccounts: [...db.locked],
  }
}
