// A minimal Chrome DevTools Protocol client over Node's built-in WebSocket.
// The harness only ever reads page state and sets location.hash, so it needs
// nothing beyond Runtime.evaluate.
import { sleep } from './sys.mjs'

export async function listTargets (port) {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`)

  return res.json()
}

export async function waitForTarget (port, predicate, { timeoutMs = 120000, intervalMs = 25 } = {}) {
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    try {
      const target = (await listTargets(port)).find(predicate)

      if (target) return target
    } catch {}
    await sleep(intervalMs)
  }

  throw new Error(`no matching CDP target on port ${port} within ${timeoutMs} ms`)
}

export async function connect (wsUrl) {
  const ws = new WebSocket(wsUrl)
  const pending = new Map()
  let nextId = 1

  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', (e) => reject(new Error(`CDP connect failed: ${e.message || 'error'}`)), { once: true })
  })

  let closed = null

  ws.addEventListener('message', (e) => {
    const msg = JSON.parse(e.data)

    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject, timer } = pending.get(msg.id)

      clearTimeout(timer)
      pending.delete(msg.id)
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)
    }
  })

  // A closed socket fails every outstanding and future call at once, instead
  // of leaving pollUntil waiting on replies that will never come.
  const failAll = (reason) => {
    closed = reason

    for (const [id, { reject, timer }] of pending) {
      clearTimeout(timer)
      reject(new Error(reason))
      pending.delete(id)
    }
  }

  ws.addEventListener('close', () => failAll('CDP socket closed'))
  ws.addEventListener('error', () => failAll('CDP socket error'))

  const send = (method, params = {}, timeoutMs = 30000) => new Promise((resolve, reject) => {
    if (closed) return reject(new Error(closed))
    const id = nextId++
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`CDP ${method} timed out after ${timeoutMs} ms`))
    }, timeoutMs)

    pending.set(id, { resolve, reject, timer })
    ws.send(JSON.stringify({ id, method, params }))
  })

  return {
    send,
    async evaluate (expression) {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })

      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)

      return r.result.value
    },
    close () {
      try {
        ws.close()
      } catch {}
    },
  }
}

// Polls `expression` until it returns a truthy value; returns that value and
// the harness time at which it was first seen.
export async function pollUntil (client, expression, { timeoutMs = 300000, intervalMs = 25 } = {}) {
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    try {
      const v = await client.evaluate(expression)

      if (v) return { value: v, t: Date.now() }
    } catch {}
    await sleep(intervalMs)
  }

  throw new Error(`timed out after ${timeoutMs} ms waiting for: ${expression.slice(0, 120)}`)
}
