// Prints the seed facts that CONTRACT.md documents, straight from the seed, so
// the contract can be checked (or regenerated) after a seed change:
//
//   node server/facts.mjs
import { createSeed, CATEGORIES, FEATURED_IDS, NOW, DAY } from './seed.mjs'
import { db, productSummary, searchProducts, statsFor, productPrice } from './store.mjs'

const seed = createSeed()
const out = (label, value) => process.stdout.write(`${label}: ${typeof value === 'string' ? value : JSON.stringify(value)}\n`)

const p1 = db.products[0]
const s1 = statsFor(1)

out('product 1', { name: p1.name, category: p1.category, images: p1.images, options: p1.options, variants: p1.variants, rating: s1.rating, reviewCount: s1.reviewCount, histogram: s1.histogram, createdAt: p1.createdAt })
for (const id of [2, 3, 4]) {
  const p = db.products[id - 1]

  out(`product ${id}`, { name: p.name, category: p.category, variants: p.variants.map((v) => `${v.id} ${v.sku} $${v.price} stock ${v.stock}`), ...productSummary(p) })
}

const outOfStock = db.products.filter((p) => p.variants.every((v) => v.stock === 0)).map((p) => p.id)
out('fully out of stock product ids', `${outOfStock.length}: ${outOfStock.join(', ')}`)

const zeroReviews = db.products.filter((p) => statsFor(p.id).reviewCount === 0).map((p) => p.id)
out('zero-review product ids', `${zeroReviews.length}: ${zeroReviews.join(', ')}`)

const someVariantsOut = db.products.filter((p) => p.variants.some((v) => v.stock === 0) && p.variants.some((v) => v.stock > 0)).length
out('products with some (not all) variants out of stock', someVariantsOut)
out('single-variant products (no options), first 10', db.products.filter((p) => p.options.length === 0).slice(0, 10).map((p) => p.id))

out('category counts', Object.fromEntries(CATEGORIES.map((c) => [c, db.products.filter((p) => p.category === c).length])))
out('in-stock count', db.products.filter((p) => p.variants.some((v) => v.stock > 0)).length)

const byPrice = db.products.map((p) => [p.id, productPrice(p)]).sort((a, b) => a[1] - b[1] || a[0] - b[0])
out('cheapest (id, price)', byPrice.slice(0, 5))
out('most expensive (id, price)', byPrice.slice(-5))
out('ratings min/max', [Math.min(...db.products.map((p) => statsFor(p.id).rating ?? 9)), Math.max(...db.products.map((p) => statsFor(p.id).rating ?? 0))])
out('reviews total', db.reviews.length)

out('featured', FEATURED_IDS.map((id) => `${id} ${db.products[id - 1].name} (${db.products[id - 1].category}) $${productSummary(db.products[id - 1]).price}`))

for (const q of ['summit', 'jacket', 'tent', 'granite', 'zzzz']) {
  const r = searchProducts({ q })

  out(`search "${q}"`, `${r.length} results, first 5: ${r.slice(0, 5).map((p) => `${p.id} ${p.name}`).join(' | ')}`)
}

out('Jackets sorted price-asc, first 3', searchProducts({ categories: ['Jackets'], sort: 'price-asc' }).slice(0, 3).map((p) => `${p.id} $${productPrice(p)}`))
out('all products sorted rating, first 3', searchProducts({ sort: 'rating' }).slice(0, 3).map((p) => `${p.id} ${statsFor(p.id).rating} (${statsFor(p.id).reviewCount})`))
out('all products sorted newest, first 3', searchProducts({ sort: 'newest' }).slice(0, 3).map((p) => `${p.id} ${p.createdAt}`))
out('price 50..100 count', searchProducts({ minPrice: 50, maxPrice: 100 }).length)
out('Tents + Packs count', searchProducts({ categories: ['Tents', 'Packs'] }).length)

const statuses = ['pending', 'processing', 'shipped', 'delivered', 'cancelled']

out('order status counts', Object.fromEntries(statuses.map((s) => [s, db.orders.filter((o) => o.status === s).length])))
for (const s of statuses) {
  out(`example ${s} order ids`, db.orders.filter((o) => o.status === s).slice(-5).map((o) => o.id))
}

out('order 1001', db.orders[0])
out('order 1500', db.orders.at(-1))

for (const uid of [1, 2, 3]) {
  const u = db.users[uid - 1]
  const orders = db.orders.filter((o) => o.userId === uid)

  out(`user ${uid} ${u.name}`, { orders: orders.map((o) => `${o.id}:${o.status}:$${o.total}`), addresses: db.addresses.filter((a) => a.userId === uid), notifications: db.notifications.filter((n) => n.userId === uid).map((n) => `${n.id} read=${n.read} ${n.title}`), newsletter: u.newsletter })
}

out('users total', db.users.length)
out('generated customers (first 5)', db.users.slice(3, 8).map((u) => `${u.id} ${u.name} ${u.email}`))

const sortedPosts = db.posts.slice().sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))

out('posts', `${db.posts.length}, newest first ids: ${sortedPosts.slice(0, 3).map((p) => p.id).join(', ')} ... last: ${sortedPosts.at(-1).id}`)
out('post 95', sortedPosts[0])
out('journal pages of 20', Math.ceil(db.posts.length / 20))

const reviews1 = db.reviews.filter((r) => r.productId === 1).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id)

out('product 1 newest 3 reviews', reviews1.slice(0, 3))
out('newsletter subscribers', [...db.newsletter])

// Mirrors GET /api/admin/stats: whole UTC days ending with the day of "now".
const end = Math.floor(NOW / DAY) * DAY + DAY
const window = (from, to) => db.orders.filter((o) => Date.parse(o.createdAt) >= from && Date.parse(o.createdAt) < to && o.status !== 'cancelled')
const sum = (list) => Math.round(list.reduce((s, o) => s + o.total, 0) * 100) / 100

for (const [range, days] of [['7d', 7], ['30d', 30], ['90d', 90]]) {
  const cur = window(end - days * DAY, end)
  const prev = window(end - 2 * days * DAY, end - days * DAY)

  out(`stats ${range}`, { orders: cur.length, revenue: sum(cur), aov: cur.length ? Math.round(sum(cur) / cur.length * 100) / 100 : 0, customers: new Set(cur.map((o) => o.userId)).size, previous: { orders: prev.length, revenue: sum(prev), customers: new Set(prev.map((o) => o.userId)).size } })
}

if (JSON.stringify(seed.products) !== JSON.stringify(createSeed().products)) throw new Error('seed is not deterministic')
