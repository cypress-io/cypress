// Static AUT for the benchmark: one page per spec, served on two ports so a
// cy.origin spec has a second origin.
import http from 'node:http'
const page = (n) => `<!doctype html><html><head><title>Page ${n}</title>
<link rel="stylesheet" href="/style.css"></head><body>
<h1 id="title">Order ${n}</h1>
<ul id="items">${Array.from({ length: 20 }, (_, i) => `<li class="item" data-sku="SKU-${n}-${i}">Item ${i}</li>`).join('')}</ul>
<button id="buy" onclick="document.getElementById('status').textContent='Purchased'">Buy</button>
<p id="status">Pending</p><script src="/app.js"></script></body></html>`
const handler = (req, res) => {
  const u = new URL(req.url, 'http://x')
  if (u.pathname === '/style.css') { res.writeHead(200, { 'content-type': 'text/css', 'cache-control': 'max-age=3600' }); return res.end('body{font-family:sans-serif}.item{padding:2px}') }
  if (u.pathname === '/app.js') { res.writeHead(200, { 'content-type': 'application/javascript', 'cache-control': 'max-age=3600' }); return res.end('window.appReady = true') }
  res.writeHead(200, { 'content-type': 'text/html' })
  res.end(page(u.searchParams.get('n') || '0'))
}
http.createServer(handler).listen(4455)
http.createServer(handler).listen(4456)
