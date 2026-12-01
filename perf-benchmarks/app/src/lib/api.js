export class ApiError extends Error {
  constructor (status, body) {
    super(body?.error ?? `Request failed with status ${status}`)
    this.status = status
    this.body = body
    this.fields = body?.fields ?? {}
  }
}

// JSON fetch wrapper. Non-2xx responses throw ApiError with the parsed body;
// network failures throw ApiError with status 0.
export async function api (path, { method = 'GET', body, headers = {}, signal } = {}) {
  const init = { method, headers: { Accept: 'application/json', ...headers }, credentials: 'same-origin', signal }

  if (body instanceof Blob || typeof body === 'string') {
    init.body = body
  } else if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }

  let res

  try {
    res = await fetch(path, init)
  } catch (err) {
    if (err?.name === 'AbortError') throw err

    throw new ApiError(0, { error: 'We couldn\'t reach Fernhill. Check your connection and try again.' })
  }

  const text = await res.text()
  let data = null

  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = { error: text }
    }
  }

  if (!res.ok) throw new ApiError(res.status, data)

  return data
}

export const isAbort = (err) => err?.name === 'AbortError'
