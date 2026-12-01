// Deterministic seed for Fernhill Outfitters.
//
// `createSeed()` builds the whole in-memory database from a fixed PRNG seed and
// a fixed "now", so every call returns identical data: POST /api/test/reset just
// calls it again. Nothing here reads the clock or Math.random.

export const NOW = Date.parse('2026-11-01T12:00:00Z')
export const SEED = 20261101
export const DAY = 24 * 60 * 60 * 1000

export const CATEGORIES = ['Jackets', 'Footwear', 'Packs', 'Tents', 'Sleeping', 'Climbing', 'Accessories', 'Kitchen']
export const FEATURED_IDS = [1, 14, 27, 101, 233, 342, 518, 777]
export const PRODUCT_COUNT = 1000
export const ORDER_COUNT = 500
export const POST_COUNT = 95
export const CUSTOMER_PASSWORD = 'Fernhill!2024'
export const ADMIN_PASSWORD = 'AdminPass!2024'

export function mulberry32 (seed) {
  let a = seed >>> 0

  return function next () {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function makeRng (seed) {
  const next = mulberry32(seed)

  const rng = {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
    sample (arr, n) {
      const copy = arr.slice()
      const out = []

      while (out.length < n && copy.length) {
        out.push(copy.splice(Math.floor(next() * copy.length), 1)[0])
      }

      return out
    },
    normal () {
      // Box-Muller, deterministic because it only uses `next`.
      const u = Math.max(next(), 1e-9)
      const v = next()

      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
    },
  }

  return rng
}

export const round2 = (n) => Math.round(n * 100) / 100
const to99 = (n) => Math.max(9.99, Math.floor(n) + 0.99)
const pad = (n, w) => String(n).padStart(w, '0')
export const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
export const iso = (ms) => new Date(ms).toISOString()

// ---------------------------------------------------------------------------
// Word lists
// ---------------------------------------------------------------------------

const PLACE_A = ['Summit', 'Granite', 'Cascade', 'Timberline', 'Juniper', 'Basalt', 'Cedar', 'Glacier', 'Aspen', 'Canyon', 'Harbor', 'Meadow', 'Sierra', 'Tundra', 'Willow', 'Boulder', 'Fjord', 'Alpine', 'Redwood', 'Talus', 'Larch', 'Sage', 'Cinder', 'Driftwood']
const PLACE_B = ['Ridge', 'Pass', 'Trail', 'Peak', 'Valley', 'Creek', 'Crest', 'Hollow', 'Point', 'Lake', 'Basin', 'Bluff', 'Mesa', 'Gorge', 'Divide', 'Notch', 'Saddle', 'Spur']

const CATEGORY_DEFS = {
  Jackets: {
    nouns: ['Shell Jacket', 'Down Parka', 'Rain Jacket', 'Fleece Hoodie', 'Softshell Jacket', 'Insulated Vest', 'Wind Shell', 'Synthetic Puffer'],
    price: [59, 449],
    options: [{ name: 'Size', values: ['XS', 'S', 'M', 'L', 'XL'], contiguous: true }, { name: 'Color', values: ['Slate', 'Moss', 'Ember', 'Glacier', 'Charcoal', 'Ochre'] }],
    blurb: 'Built for shoulder-season ridgelines and surprise squalls',
  },
  Footwear: {
    nouns: ['Hiking Boot', 'Trail Runner', 'Approach Shoe', 'Camp Sandal', 'Mountaineering Boot', 'Waterproof Mid', 'Winter Boot'],
    price: [49, 329],
    options: [{ name: 'Size', values: ['7', '8', '9', '10', '11', '12'], contiguous: true }, { name: 'Color', values: ['Stone', 'Black', 'Clay', 'Olive'] }],
    blurb: 'Grippy, stable and broken in from the first mile',
  },
  Packs: {
    nouns: ['Daypack', 'Backpacking Pack', 'Hydration Vest', 'Duffel', 'Summit Pack', 'Hip Pack', 'Travel Pack'],
    price: [29, 349],
    options: [{ name: 'Capacity', values: ['20L', '30L', '45L', '65L'], contiguous: true, step: 20 }, { name: 'Color', values: ['Slate', 'Moss', 'Ember', 'Sand'] }],
    blurb: 'Carries comfortably from trailhead to high camp',
  },
  Tents: {
    nouns: ['Backpacking Tent', 'Dome Tent', 'Ultralight Shelter', 'Basecamp Tent', 'Bivy', 'Tarp Shelter'],
    price: [89, 459],
    options: [{ name: 'Capacity', values: ['1P', '2P', '3P', '4P'], contiguous: true, step: 40 }],
    blurb: 'Pitches fast and sheds wind on exposed sites',
  },
  Sleeping: {
    nouns: ['Down Sleeping Bag', 'Synthetic Quilt', 'Sleeping Pad', 'Camp Pillow', 'Bag Liner'],
    price: [19, 399],
    options: [{ name: 'Length', values: ['Regular', 'Long'], contiguous: true, step: 15 }],
    blurb: 'Warm, packable and quiet when you roll over',
  },
  Climbing: {
    nouns: ['Harness', 'Belay Device', 'Locking Carabiner', 'Climbing Shoe', 'Chalk Bag', 'Dynamic Rope', 'Quickdraw Set', 'Helmet'],
    price: [12, 299],
    options: [{ name: 'Size', values: ['S', 'M', 'L'], contiguous: true }],
    blurb: 'Certified, light and easy to handle with cold fingers',
  },
  Accessories: {
    nouns: ['Trekking Poles', 'Headlamp', 'Beanie', 'Merino Socks', 'Sun Hoodie', 'Gaiters', 'Water Filter', 'Insulated Bottle'],
    price: [9, 129],
    options: [{ name: 'Color', values: ['Slate', 'Moss', 'Ember', 'Black'], optional: true }],
    blurb: 'The small things that make a long day better',
  },
  Kitchen: {
    nouns: ['Camp Stove', 'Titanium Pot', 'Spork Set', 'Coffee Press', 'Cook Set', 'Fuel Canister', 'Collapsible Bowl'],
    price: [9, 179],
    options: [],
    blurb: 'Hot coffee at sunrise, dinner at the tailgate',
  },
}

const COLOR_CODES = { Slate: 'SLT', Moss: 'MOS', Ember: 'EMB', Glacier: 'GLC', Charcoal: 'CHR', Ochre: 'OCH', Stone: 'STN', Black: 'BLK', Clay: 'CLY', Olive: 'OLV', Sand: 'SND' }

const FIRST_NAMES = ['Jordan', 'Priya', 'Mateo', 'Hannah', 'Kenji', 'Sofia', 'Malik', 'Elena', 'Noah', 'Amara', 'Lucas', 'Isabel', 'Owen', 'Nadia', 'Rafael', 'Grace', 'Theo', 'Leila', 'Caleb', 'Mei', 'Daniel', 'Zara', 'Felix', 'Rosa', 'Ethan', 'Yara', 'Samuel', 'Ingrid', 'Arjun', 'Chloe', 'Diego', 'Freya']
const LAST_NAMES = ['Nguyen', 'Patel', 'Garcia', 'Kowalski', 'Tanaka', 'Rossi', 'Johnson', 'Haddad', 'Fischer', 'Mensah', 'Silva', 'Novak', 'Brennan', 'Lindqvist', 'Moreau', 'Castillo', 'Byrne', 'Sato', 'Andersen', 'Delgado', 'Whitaker', 'Osei', 'Larsen', 'Romero']

const STREETS = ['Alder Street', 'Birch Avenue', 'Cedar Lane', 'Douglas Fir Road', 'Elm Court', 'Foothill Boulevard', 'Granite Way', 'Hemlock Drive', 'Ironwood Place', 'Juniper Terrace', 'Kestrel Road', 'Larkspur Lane', 'Maple Avenue', 'Northgate Drive', 'Oak Hollow Road', 'Pinecrest Avenue', 'Quarry Road', 'Ridgeview Drive', 'Spruce Street', 'Tamarack Way']
export const CITIES = [
  { city: 'Portland', state: 'OR', zip: '97205' },
  { city: 'Seattle', state: 'WA', zip: '98101' },
  { city: 'Boise', state: 'ID', zip: '83702' },
  { city: 'Denver', state: 'CO', zip: '80202' },
  { city: 'Bend', state: 'OR', zip: '97701' },
  { city: 'Missoula', state: 'MT', zip: '59801' },
  { city: 'Flagstaff', state: 'AZ', zip: '86001' },
  { city: 'Bozeman', state: 'MT', zip: '59715' },
  { city: 'Salt Lake City', state: 'UT', zip: '84101' },
  { city: 'Asheville', state: 'NC', zip: '28801' },
  { city: 'Burlington', state: 'VT', zip: '05401' },
  { city: 'Duluth', state: 'MN', zip: '55802' },
  { city: 'Sacramento', state: 'CA', zip: '95814' },
  { city: 'Santa Fe', state: 'NM', zip: '87501' },
  { city: 'Reno', state: 'NV', zip: '89501' },
  { city: 'Spokane', state: 'WA', zip: '99201' },
]

const REVIEW_TITLES = {
  5: ['Worth every penny', 'My new favorite', 'Exceeded expectations', 'Bombproof', 'Perfect for the PCT', 'Absolutely love it'],
  4: ['Great, with one nitpick', 'Solid choice', 'Very happy overall', 'Does the job well', 'Good value'],
  3: ['It is fine', 'Mixed feelings', 'Average at best', 'Okay for the price'],
  2: ['Disappointed', 'Did not hold up', 'Runs small', 'Not as described'],
  1: ['Returned it', 'Fell apart on day one', 'Would not buy again', 'Avoid'],
}
const REVIEW_BODIES = {
  5: ['Took this on a four-day trip through the Enchantments and it performed flawlessly.', 'Light, tough and well thought out. The details show real trail experience.', 'Used it all season from desert to alpine and it still looks new.'],
  4: ['Really good overall. I wish it packed down a little smaller, but no regrets.', 'Comfortable and well made. Sizing ran slightly large for me.', 'Great performance in wet weather. The color is a bit darker than the photos.'],
  3: ['Does what it says, nothing more. Fine for casual weekend use.', 'Decent quality but I expected more for the price.', 'Works, but the zipper feels flimsy compared with my old one.'],
  2: ['Started showing wear after only a few outings, which was frustrating.', 'The fit was off and customer service took a while to respond.', 'Heavier than listed and not very comfortable on long days.'],
  1: ['A seam failed on the first weekend. Sent it straight back.', 'Not usable for what I needed. Very disappointed with the quality.', 'Arrived damaged and the replacement had the same problem.'],
}

const POST_TOPICS = ['Layering', 'Trail Running', 'Winter Camping', 'Ultralight Packing', 'Bouldering', 'Backcountry Cooking', 'Leave No Trace', 'Thru-Hiking', 'Gear Repair', 'Navigation', 'Hydration', 'Family Camping', 'Desert Trekking', 'Alpine Starts', 'Rain Gear', 'Footcare', 'Bikepacking', 'Car Camping', 'Avalanche Safety']
const POST_FORMATS = ['A Beginner\'s Guide to', 'Ten Lessons From a Season of', 'The Fernhill Field Guide to', 'What We Learned About', 'Myths and Truths of', 'Our Staff Picks for']
const POST_AUTHORS = ['Ava Thompson', 'Rafael Castillo', 'Mei Tanaka', 'Owen Brennan', 'Nadia Haddad', 'Freya Lindqvist']

// ---------------------------------------------------------------------------
// Builders (shared by the seed and by POST /api/test/seed)
// ---------------------------------------------------------------------------

function buildVariants (productId, def, rng, chosen, basePrice) {
  const variants = []
  const combos = [[]]

  for (const opt of chosen) {
    const next = []

    for (const combo of combos) {
      for (const value of opt.values) next.push([...combo, [opt.name, value]])
    }

    combos.splice(0, combos.length, ...next)
  }

  for (const combo of combos) {
    const options = Object.fromEntries(combo)
    let price = basePrice

    for (const [name, value] of combo) {
      const optDef = def.options.find((o) => o.name === name)

      if (optDef?.step) price += optDef.values.indexOf(value) * optDef.step
    }

    const idParts = combo.map(([, value]) => slugify(value))
    const skuParts = combo.map(([name, value]) => (name === 'Color' ? COLOR_CODES[value] : value.toUpperCase().replace(/[^A-Z0-9]/g, '')))

    variants.push({
      id: idParts.length ? `${productId}-${idParts.join('-')}` : `${productId}-default`,
      sku: ['FH', pad(productId, 4), ...skuParts].join('-'),
      options,
      price: Math.min(499.99, to99(price)),
      stock: rng.chance(0.12) ? 0 : rng.int(1, 25),
    })
  }

  return variants
}

function describe (name, category, rng) {
  const def = CATEGORY_DEFS[category]
  const extras = ['Recycled face fabric and PFC-free water repellency.', 'Backed by the Fernhill lifetime repair promise.', 'Field tested by our guides in the North Cascades.', 'Packs into its own pocket for easy stowing.', 'Reinforced at every high-wear point.']

  return `${def.blurb}. The ${name} balances weight, durability and comfort. ${rng.pick(extras)}`
}

export function buildProduct (id, rng, usedNames, overrides = {}) {
  const category = overrides.category ?? rng.pick(CATEGORIES)
  const def = CATEGORY_DEFS[category]
  let name = overrides.name

  for (let attempt = 0; !name || (usedNames.has(name) && !overrides.name); attempt++) {
    name = `${rng.pick(PLACE_A)} ${rng.pick(PLACE_B)} ${rng.pick(def.nouns)}`
    if (attempt > 50) name = `${name} ${id}`
  }

  usedNames.add(name)

  const chosen = []

  for (const opt of def.options) {
    if (opt.optional && rng.chance(0.5)) continue

    let values

    if (opt.contiguous) {
      const n = rng.int(Math.min(2, opt.values.length), opt.values.length)
      const start = rng.int(0, opt.values.length - n)
      values = opt.values.slice(start, start + n)
    } else {
      values = rng.sample(opt.values, rng.int(1, Math.min(3, opt.values.length)))
    }

    chosen.push({ name: opt.name, values })
  }

  const basePrice = def.price[0] + rng.next() * (def.price[1] - def.price[0])
  const variants = buildVariants(id, def, rng, chosen, basePrice)
  const imageCount = rng.int(1, 4)

  if (rng.chance(0.05)) variants.forEach((v) => { v.stock = 0 })

  return {
    id,
    name,
    slug: slugify(name),
    category,
    description: describe(name, category, rng),
    options: chosen,
    variants,
    images: Array.from({ length: imageCount }, (_, i) => `/images/products/${id}/${i + 1}.svg`),
    createdAt: iso(NOW - Math.floor(rng.next() * 730 * DAY)),
    quality: 1 + rng.next() * 4,
  }
}

function buildReviews (product, count, rng, startId) {
  const reviews = []

  for (let i = 0; i < count; i++) {
    const rating = Math.max(1, Math.min(5, Math.round(product.quality + rng.normal() * 0.9)))
    const first = rng.pick(FIRST_NAMES)
    const last = rng.pick(LAST_NAMES)

    reviews.push({
      id: startId + i,
      productId: product.id,
      author: `${first} ${last[0]}.`,
      rating,
      title: rng.pick(REVIEW_TITLES[rating]),
      body: rng.pick(REVIEW_BODIES[rating]),
      verified: rng.chance(0.7),
      createdAt: iso(NOW - Math.floor((i + 1) * (rng.int(2, 9) * DAY + rng.int(0, DAY)))),
    })
  }

  return reviews
}

export function makeAddress (id, name, rng, label = 'Home', isDefault = false) {
  const place = rng.pick(CITIES)

  return {
    id,
    label,
    name,
    line1: `${rng.int(100, 9899)} ${rng.pick(STREETS)}`,
    line2: rng.chance(0.3) ? `Apt ${rng.int(1, 40)}${rng.pick(['A', 'B', 'C'])}` : '',
    city: place.city,
    state: place.state,
    zip: place.zip,
    country: 'US',
    phone: `(${rng.int(201, 989)}) 555-${pad(rng.int(100, 199), 4)}`,
    isDefault,
  }
}

export const SHIPPING_METHODS = [
  { id: 'standard', label: 'Standard', description: '5–7 business days', price: 5.99, freeOver: 100 },
  { id: 'express', label: 'Express', description: '2–3 business days', price: 14.99 },
  { id: 'overnight', label: 'Overnight', description: 'Next business day', price: 29.99 },
]

export const PROMO_CODES = {
  SAVE10: { code: 'SAVE10', kind: 'percent', value: 10, description: '10% off your order' },
  FREESHIP: { code: 'FREESHIP', kind: 'shipping', value: 0, description: 'Free shipping' },
  EXPIRED20: { code: 'EXPIRED20', expired: true },
}

export function shippingPrice (method, discountedSubtotal, promo) {
  const def = SHIPPING_METHODS.find((m) => m.id === method) ?? SHIPPING_METHODS[0]

  if (promo?.kind === 'shipping') return 0
  if (def.freeOver && discountedSubtotal > def.freeOver) return 0

  return def.price
}

export function priceOrder (items, promo, method) {
  const subtotal = round2(items.reduce((sum, i) => sum + i.price * i.qty, 0))
  const discount = promo?.kind === 'percent' ? round2(subtotal * promo.value / 100) : 0
  const shipping = shippingPrice(method, round2(subtotal - discount), promo)

  return { subtotal, discount, shipping, total: round2(subtotal - discount + shipping) }
}

export function statusForAge (ageDays, rng) {
  if (rng.chance(0.06)) return 'cancelled'
  if (ageDays < 5) return rng.chance(0.6) ? 'pending' : 'processing'
  if (ageDays < 12) return rng.chance(0.5) ? 'processing' : 'shipped'
  if (ageDays < 25) return rng.chance(0.7) ? 'shipped' : 'delivered'

  return 'delivered'
}

export function buildOrder (id, user, address, createdAtMs, status, products, rng) {
  const lineCount = rng.int(1, 4)
  const items = []
  const usedVariants = new Set()

  while (items.length < lineCount) {
    const product = products[rng.int(0, products.length - 1)]
    const variant = rng.pick(product.variants)

    if (usedVariants.has(variant.id)) continue

    usedVariants.add(variant.id)
    items.push({
      productId: product.id,
      variantId: variant.id,
      name: product.name,
      sku: variant.sku,
      options: variant.options,
      price: variant.price,
      qty: rng.int(1, 3),
      image: product.images[0],
    })
  }

  const roll = rng.next()
  const promo = roll < 0.1 ? PROMO_CODES.SAVE10 : roll < 0.15 ? PROMO_CODES.FREESHIP : null
  const methodRoll = rng.next()
  const shippingMethod = methodRoll < 0.7 ? 'standard' : methodRoll < 0.9 ? 'express' : 'overnight'

  return {
    id,
    userId: user.id,
    customerName: user.name,
    email: user.email,
    status,
    createdAt: iso(createdAtMs),
    items,
    promoCode: promo?.code ?? null,
    shippingMethod,
    shippingAddress: { name: address.name, line1: address.line1, line2: address.line2, city: address.city, state: address.state, zip: address.zip, country: address.country, phone: address.phone },
    payment: { brand: 'Visa', last4: '4242' },
    ...priceOrder(items, promo, shippingMethod),
  }
}

// ---------------------------------------------------------------------------
// The seed
// ---------------------------------------------------------------------------

export function createSeed () {
  const rng = makeRng(SEED)
  const usedNames = new Set()

  // Users ------------------------------------------------------------------
  const users = [
    { id: 1, name: 'Ava Thompson', email: 'ava.thompson@example.com', password: CUSTOMER_PASSWORD, role: 'customer', phone: '(503) 555-0142', bio: 'Weekend peak bagger and camp-coffee snob based in Portland.', newsletter: true },
    { id: 2, name: 'Liam Okafor', email: 'liam.okafor@example.com', password: CUSTOMER_PASSWORD, role: 'customer', phone: '(720) 555-0187', bio: '', newsletter: false },
    { id: 3, name: 'Morgan Reyes', email: 'morgan.reyes@example.com', password: ADMIN_PASSWORD, role: 'admin', phone: '(503) 555-0100', bio: 'Operations lead at Fernhill Outfitters.', newsletter: false },
  ]
  const usedEmails = new Set(users.map((u) => u.email))

  while (users.length < 43) {
    const first = rng.pick(FIRST_NAMES)
    const last = rng.pick(LAST_NAMES)
    const email = `${first}.${last}@example.com`.toLowerCase()

    if (usedEmails.has(email)) continue

    usedEmails.add(email)
    users.push({ id: users.length + 1, name: `${first} ${last}`, email, password: CUSTOMER_PASSWORD, role: 'customer', phone: `(${rng.int(201, 989)}) 555-${pad(rng.int(100, 199), 4)}`, bio: '', newsletter: rng.chance(0.4) })
  }

  for (const u of users) {
    u.createdAt = iso(NOW - (400 - u.id) * DAY)
    u.avatarUrl = null
  }

  // Addresses --------------------------------------------------------------
  const addresses = [
    { id: 1, userId: 1, label: 'Home', name: 'Ava Thompson', line1: '1428 Alder Street', line2: 'Apt 3B', city: 'Portland', state: 'OR', zip: '97205', country: 'US', phone: '(503) 555-0142', isDefault: true },
    { id: 2, userId: 1, label: 'Work', name: 'Ava Thompson', line1: '900 SW Market Street', line2: 'Suite 1200', city: 'Portland', state: 'OR', zip: '97201', country: 'US', phone: '(503) 555-0199', isDefault: false },
    { id: 3, userId: 2, label: 'Home', name: 'Liam Okafor', line1: '2210 Larimer Street', line2: '', city: 'Denver', state: 'CO', zip: '80205', country: 'US', phone: '(720) 555-0187', isDefault: true },
  ]

  for (const u of users.slice(3)) {
    addresses.push({ ...makeAddress(addresses.length + 1, u.name, rng, 'Home', true), userId: u.id })
  }

  // Products ---------------------------------------------------------------
  const products = []

  for (let id = 1; id <= PRODUCT_COUNT; id++) {
    products.push(buildProduct(id, rng, usedNames))
  }

  // Product 1: the documented hero product.
  const p1 = products[0]
  usedNames.delete(p1.name)
  Object.assign(p1, {
    name: 'Summit Ridge Shell Jacket',
    slug: 'summit-ridge-shell-jacket',
    category: 'Jackets',
    description: 'A fully seam-taped three-layer shell for long alpine days. Pit zips dump heat on the climb, the helmet-compatible hood cinches down in one pull, and the recycled face fabric shrugs off sleet without wetting out.',
    options: [{ name: 'Size', values: ['S', 'M', 'L'] }, { name: 'Color', values: ['Slate', 'Moss'] }],
    variants: [
      { id: '1-s-slate', sku: 'FH-0001-S-SLT', options: { Size: 'S', Color: 'Slate' }, price: 189.99, stock: 12 },
      { id: '1-s-moss', sku: 'FH-0001-S-MOS', options: { Size: 'S', Color: 'Moss' }, price: 199.99, stock: 4 },
      { id: '1-m-slate', sku: 'FH-0001-M-SLT', options: { Size: 'M', Color: 'Slate' }, price: 189.99, stock: 9 },
      { id: '1-m-moss', sku: 'FH-0001-M-MOS', options: { Size: 'M', Color: 'Moss' }, price: 199.99, stock: 2 },
      { id: '1-l-slate', sku: 'FH-0001-L-SLT', options: { Size: 'L', Color: 'Slate' }, price: 189.99, stock: 0 },
      { id: '1-l-moss', sku: 'FH-0001-L-MOS', options: { Size: 'L', Color: 'Moss' }, price: 199.99, stock: 0 },
    ],
    images: [1, 2, 3, 4].map((n) => `/images/products/1/${n}.svg`),
    createdAt: iso(NOW - 45 * DAY),
    quality: 4.3,
  })
  usedNames.add(p1.name)

  // Product 2: completely out of stock.
  const p2 = products[1]
  usedNames.delete(p2.name)
  Object.assign(p2, {
    name: 'Granite Pass Hiking Boot',
    slug: 'granite-pass-hiking-boot',
    category: 'Footwear',
    description: 'A full-grain leather boot with a stiff shank for long days off trail. Back in stock soon.',
    options: [{ name: 'Size', values: ['8', '9', '10', '11'] }],
    variants: ['8', '9', '10', '11'].map((s) => ({ id: `2-${s}`, sku: `FH-0002-${s}`, options: { Size: s }, price: 229.99, stock: 0 })),
    images: [1, 2].map((n) => `/images/products/2/${n}.svg`),
    quality: 4.1,
  })
  usedNames.add(p2.name)

  // Product 3: in stock but nobody has reviewed it yet.
  const p3 = products[2]
  usedNames.delete(p3.name)
  Object.assign(p3, {
    name: 'Cascade Crest Backpacking Tent',
    slug: 'cascade-crest-backpacking-tent',
    category: 'Tents',
    description: 'A freestanding two-door tent that pitches in under three minutes and weighs less than a liter of water per person.',
    options: [{ name: 'Capacity', values: ['2P', '3P'] }],
    variants: [
      { id: '3-2p', sku: 'FH-0003-2P', options: { Capacity: '2P' }, price: 349.99, stock: 7 },
      { id: '3-3p', sku: 'FH-0003-3P', options: { Capacity: '3P' }, price: 389.99, stock: 3 },
    ],
    images: [1, 2, 3].map((n) => `/images/products/3/${n}.svg`),
  })
  usedNames.add(p3.name)

  // Product 4: a single-variant product with no options.
  const p4 = products[3]
  usedNames.delete(p4.name)
  Object.assign(p4, {
    name: 'Basalt Point Titanium Pot',
    slug: 'basalt-point-titanium-pot',
    category: 'Kitchen',
    description: 'A 750 ml titanium pot with folding handles and a strainer lid. A fuel canister and stove nest inside.',
    options: [],
    variants: [{ id: '4-default', sku: 'FH-0004', options: {}, price: 44.99, stock: 30 }],
    images: ['/images/products/4/1.svg'],
  })
  usedNames.add(p4.name)

  // Featured products are always in stock.
  for (const id of FEATURED_IDS) {
    const p = products[id - 1]

    if (!p.variants.some((v) => v.stock > 0)) p.variants[0].stock = 10
  }

  // Price extremes: the cheapest and the most expensive catalog prices.
  const byPrice = products.slice(4).sort((a, b) => Math.min(...a.variants.map((v) => v.price)) - Math.min(...b.variants.map((v) => v.price)))
  byPrice[0].variants.forEach((v) => { v.price = 9.99 })
  byPrice[byPrice.length - 1].variants.forEach((v) => { v.price = 499.99 })

  // Reviews ----------------------------------------------------------------
  const reviews = []

  for (const p of products) {
    let count

    if (p.id === 1) count = 37
    else if (p.id === 3) count = 0
    else count = rng.chance(0.06) ? 0 : rng.int(1, 45)

    reviews.push(...buildReviews(p, count, rng, reviews.length + 1))
  }

  // Orders -----------------------------------------------------------------
  const orders = []
  const span = 120 * DAY
  const avaOrderSlots = new Set([12, 57, 103, 160, 222, 287, 340, 395, 431, 462, 488, 497])
  const liamOrderSlots = new Set([30, 140, 250, 330, 410, 455, 480, 495])
  const shoppers = users.slice(3)

  for (let i = 1; i <= ORDER_COUNT; i++) {
    const createdAtMs = NOW - span + Math.floor((i - 0.5) * span / ORDER_COUNT) - rng.int(0, 3 * 60 * 60 * 1000)
    let user

    if (avaOrderSlots.has(i)) user = users[0]
    else if (liamOrderSlots.has(i)) user = users[1]
    else user = rng.pick(shoppers)

    const address = addresses.find((a) => a.userId === user.id && a.isDefault)
    const status = statusForAge((NOW - createdAtMs) / DAY, rng)

    orders.push(buildOrder(1000 + i, user, address, createdAtMs, status, products, rng))
  }

  // Fixed statuses that the seeded notifications and Ava's history refer to.
  const forced = { 1222: 'cancelled', 1488: 'delivered', 1495: 'processing', 1497: 'shipped' }

  for (const o of orders) {
    if (forced[o.id]) o.status = forced[o.id]
  }

  // Journal ----------------------------------------------------------------
  const posts = []

  for (let id = 1; id <= POST_COUNT; id++) {
    const topic = POST_TOPICS[(id - 1) % POST_TOPICS.length]
    const format = POST_FORMATS[Math.floor((id - 1) / POST_TOPICS.length) % POST_FORMATS.length]
    const title = `${format} ${topic}`

    posts.push({
      id,
      slug: `${slugify(title)}-${id}`,
      title,
      excerpt: `${rng.pick(['Our guides', 'Two of our store staff', 'A long-time customer', 'The Fernhill repair team'])} share what actually works when it comes to ${topic.toLowerCase()}, from trailhead prep to the walk out.`,
      body: [
        `${topic} looks simple from the parking lot. Out on the trail it is a hundred small decisions, and most of them are made before you leave home.`,
        `We asked the people who spend the most nights outside what they wish they had known sooner. Their answers were practical, occasionally contradictory and always hard-won.`,
        `Start small, test your system close to the car, and write down what you would change. Next trip, change one thing at a time.`,
      ],
      author: POST_AUTHORS[(id * 7) % POST_AUTHORS.length],
      readMinutes: rng.int(3, 12),
      image: `/images/posts/${id}.svg`,
      publishedAt: iso(NOW - (POST_COUNT - id) * 4 * DAY - rng.int(0, 12) * 60 * 60 * 1000),
    })
  }

  // Notifications ------------------------------------------------------------
  const notifications = [
    { id: 1, userId: 1, kind: 'order', title: 'Order #1497 has shipped', body: 'Your Summit Ridge Shell Jacket is on its way. Track it from your order history.', link: '/account/orders/1497', read: false, createdAt: iso(NOW - 3 * 60 * 60 * 1000) },
    { id: 2, userId: 1, kind: 'price-drop', title: 'Price drop on a saved item', body: 'The Cascade Crest Backpacking Tent you viewed is now $349.99.', link: '/products/3', read: false, createdAt: iso(NOW - 20 * 60 * 60 * 1000) },
    { id: 3, userId: 1, kind: 'review', title: 'Your review was published', body: 'Thanks for reviewing the Basalt Point Titanium Pot. 12 people found it helpful.', link: '/products/4', read: false, createdAt: iso(NOW - 2 * DAY) },
    { id: 4, userId: 1, kind: 'order', title: 'Order #1488 was delivered', body: 'We hope you love your gear. Let us know how it performs.', link: '/account/orders/1488', read: true, createdAt: iso(NOW - 5 * DAY) },
    { id: 5, userId: 1, kind: 'restock', title: 'Back in stock: Granite Pass Hiking Boot', body: 'Sizes 9 and 10 are expected next week. We will let you know.', link: '/products/2', read: true, createdAt: iso(NOW - 9 * DAY) },
    { id: 6, userId: 1, kind: 'account', title: 'New sign-in to your account', body: 'We noticed a sign-in from Chrome on Linux. If this was you, no action is needed.', link: '/account', read: true, createdAt: iso(NOW - 14 * DAY) },
    { id: 7, userId: 1, kind: 'promo', title: 'Members save 10% this weekend', body: 'Use code SAVE10 at checkout on any order.', link: '/products', read: true, createdAt: iso(NOW - 21 * DAY) },
    { id: 8, userId: 2, kind: 'order', title: 'Order #1495 is being packed', body: 'Our warehouse team is getting your order ready.', link: '/account/orders/1495', read: false, createdAt: iso(NOW - 6 * 60 * 60 * 1000) },
    { id: 9, userId: 2, kind: 'promo', title: 'Members save 10% this weekend', body: 'Use code SAVE10 at checkout on any order.', link: '/products', read: true, createdAt: iso(NOW - 21 * DAY) },
    { id: 10, userId: 3, kind: 'account', title: 'Orders are waiting to ship', body: 'Pending and processing orders need attention in the back office.', link: '/admin/orders', read: false, createdAt: iso(NOW - 60 * 60 * 1000) },
  ]

  return {
    users,
    addresses,
    products,
    reviews,
    orders,
    posts,
    notifications,
    featured: FEATURED_IDS.slice(),
    newsletter: new Set(users.filter((u) => u.newsletter).map((u) => u.email)),
    outbox: [],
    contacts: [],
    avatars: new Map(),
    failedLogins: new Map(),
    locked: new Set(),
    resetTokens: new Map(),
    ssoCodes: new Map(),
    seq: {
      product: PRODUCT_COUNT,
      order: 1000 + ORDER_COUNT,
      review: reviews.length,
      address: addresses.length,
      notification: notifications.length,
      email: 0,
      contact: 0,
      seedRound: 0,
    },
  }
}
