// Generated SVG artwork for products, categories, journal posts and the hero.
// Deterministic for a given id, so screenshots stay stable between runs.

const PALETTES = [
  ['#2f4f4f', '#6b8f71', '#d9e4dd'],
  ['#3d405b', '#81b29a', '#f2cc8f'],
  ['#264653', '#2a9d8f', '#e9c46a'],
  ['#344e41', '#588157', '#dad7cd'],
  ['#3a3335', '#d81e5b', '#f0544f'],
  ['#1d3557', '#457b9d', '#a8dadc'],
  ['#582f0e', '#936639', '#c2c5aa'],
  ['#22223b', '#4a4e69', '#c9ada7'],
]

const GLYPHS = {
  Jackets: 'M300 250 L400 200 L500 250 L560 420 L510 440 L500 600 L300 600 L290 440 L240 420 Z',
  Footwear: 'M240 520 L300 380 L380 380 L400 450 L560 480 L580 560 L240 560 Z',
  Packs: 'M300 260 Q400 180 500 260 L520 600 L280 600 Z',
  Tents: 'M200 600 L400 240 L600 600 Z',
  Sleeping: 'M260 300 Q400 220 540 300 L520 600 L280 600 Z',
  Climbing: 'M400 220 A140 140 0 1 1 399 220 Z',
  Accessories: 'M380 220 L420 220 L430 600 L370 600 Z',
  Kitchen: 'M260 360 L540 360 L520 580 L280 580 Z',
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]))

export function productSvg (product, n) {
  const pal = PALETTES[(product.id + n) % PALETTES.length]
  const glyph = GLYPHS[product.category] ?? GLYPHS.Accessories
  const angle = (product.id * 37 + n * 53) % 360

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800" width="800" height="800" role="img" aria-label="${esc(product.name)}, image ${n}">
<defs><linearGradient id="g" gradientTransform="rotate(${angle} .5 .5)"><stop offset="0" stop-color="${pal[0]}"/><stop offset="1" stop-color="${pal[1]}"/></linearGradient></defs>
<rect width="800" height="800" fill="url(#g)"/>
<circle cx="${560 + (n * 40) % 120}" cy="${180 + (n * 30) % 90}" r="70" fill="${pal[2]}" opacity=".55"/>
<path d="M0 700 L180 560 L320 650 L520 470 L800 690 L800 800 L0 800 Z" fill="#000" opacity=".18"/>
<path d="${glyph}" fill="${pal[2]}" opacity=".92" transform="translate(0 ${n * 6})"/>
<text x="40" y="760" font-family="system-ui, sans-serif" font-size="34" fill="#fff" opacity=".85">${esc(product.name)}</text>
</svg>`
}

export function categorySvg (name, index) {
  const pal = PALETTES[index % PALETTES.length]
  const glyph = GLYPHS[name] ?? GLYPHS.Accessories

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500" role="img" aria-label="${esc(name)}">
<rect width="800" height="500" fill="${pal[0]}"/>
<path d="M0 420 L200 300 L360 380 L560 230 L800 400 L800 500 L0 500 Z" fill="${pal[1]}"/>
<path d="${glyph}" fill="${pal[2]}" transform="translate(0 -110) scale(1 .8)" opacity=".9"/>
</svg>`
}

export function postSvg (post) {
  const pal = PALETTES[post.id % PALETTES.length]

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 600" width="1200" height="600" role="img" aria-label="${esc(post.title)}">
<rect width="1200" height="600" fill="${pal[1]}"/>
<circle cx="${200 + (post.id * 97) % 800}" cy="160" r="90" fill="${pal[2]}" opacity=".7"/>
<path d="M0 520 L260 300 L480 450 L760 220 L1200 500 L1200 600 L0 600 Z" fill="${pal[0]}"/>
</svg>`
}

export function heroSvg () {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 700" width="1600" height="700" role="img" aria-label="Sunrise over a mountain ridge">
<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1d3557"/><stop offset=".6" stop-color="#e76f51"/><stop offset="1" stop-color="#f4a261"/></linearGradient></defs>
<rect width="1600" height="700" fill="url(#sky)"/>
<circle cx="1180" cy="420" r="120" fill="#ffd166" opacity=".9"/>
<path d="M0 560 L240 330 L420 470 L700 210 L980 480 L1200 360 L1600 560 L1600 700 L0 700 Z" fill="#264653"/>
<path d="M0 640 L300 500 L560 610 L860 470 L1200 620 L1600 520 L1600 700 L0 700 Z" fill="#1b2f38"/>
</svg>`
}

export function avatarPlaceholderSvg (name) {
  const initials = name.split(' ').map((p) => p[0]).join('').slice(0, 2).toUpperCase()

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200"><rect width="200" height="200" rx="100" fill="#588157"/><text x="100" y="125" text-anchor="middle" font-family="system-ui, sans-serif" font-size="72" fill="#fff">${esc(initials)}</text></svg>`
}
