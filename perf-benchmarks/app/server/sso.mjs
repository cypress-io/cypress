// FernID: the identity provider for "Sign in with FernID". It runs on its own
// port and is reached as http://127.0.0.1:<sso-port>, a different origin from
// the app, so the round trip is a real cross-origin navigation.
//
// FernID keeps no session of its own: every /authorize shows the sign-in form.
import express from 'express'

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]))

const STYLE = `
*{box-sizing:border-box}
body{margin:0;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:#0f2a2e;color:#1b1f23;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:16px}
main{background:#fff;border-radius:14px;padding:32px;width:100%;max-width:400px;box-shadow:0 20px 60px rgba(0,0,0,.35)}
.brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:20px;color:#0f2a2e;margin-bottom:4px}
.brand span{display:inline-grid;place-items:center;width:34px;height:34px;border-radius:9px;background:#2a9d8f;color:#fff}
p.sub{margin:0 0 20px;color:#57606a;font-size:14px}
label{display:block;font-weight:600;font-size:14px;margin:14px 0 6px}
input{width:100%;padding:10px 12px;border:1px solid #c9d1d9;border-radius:8px;font:inherit}
input:focus{outline:2px solid #2a9d8f;border-color:#2a9d8f}
.actions{display:flex;gap:10px;margin-top:22px}
button{flex:1;padding:10px 14px;border-radius:8px;font:inherit;font-weight:600;cursor:pointer;border:1px solid transparent}
button.primary{background:#2a9d8f;color:#fff}
button.secondary{background:#fff;border-color:#c9d1d9;color:#1b1f23}
.error{background:#fdecea;color:#8a1c12;border-radius:8px;padding:10px 12px;font-size:14px;margin:0 0 6px}
.fine{margin-top:18px;font-size:12px;color:#57606a}
`

function page (title, body, status = 200) {
  return {
    status,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`,
  }
}

function loginForm ({ clientId, redirectUri, state, email = '', error = '' }) {
  return page('Sign in · FernID', `
<div class="brand"><span aria-hidden="true">F</span>FernID</div>
<p class="sub">Sign in to continue to <strong>Fernhill Outfitters</strong></p>
${error ? `<p class="error" role="alert" data-test="sso-error">${esc(error)}</p>` : ''}
<form method="post" action="/authorize" data-test="sso-form" novalidate>
  <input type="hidden" name="client_id" value="${esc(clientId)}">
  <input type="hidden" name="redirect_uri" value="${esc(redirectUri)}">
  <input type="hidden" name="state" value="${esc(state)}">
  <label for="sso-email">Email</label>
  <input id="sso-email" name="email" type="email" autocomplete="username" value="${esc(email)}" data-test="sso-email">
  <label for="sso-password">Password</label>
  <input id="sso-password" name="password" type="password" autocomplete="current-password" data-test="sso-password">
  <div class="actions">
    <button class="primary" type="submit" name="action" value="login" data-test="sso-submit">Sign in</button>
    <button class="secondary" type="submit" name="action" value="cancel" data-test="sso-cancel">Cancel</button>
  </div>
</form>
<p class="fine">FernID is the single sign-on service for Fernhill staff and members.</p>`, error ? 401 : 200)
}

export function createSsoApp ({ appOrigin, findUserByEmail, issueCode, isLocked }) {
  const app = express()
  const expectedRedirect = `${appOrigin}/sso/callback`

  app.disable('x-powered-by')
  app.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    next()
  })

  const send = (res, { status, html }) => res.status(status).type('html').send(html)

  function checkRequest ({ client_id: clientId, redirect_uri: redirectUri, state }) {
    if (clientId !== 'fernhill') return 'Unknown application.'
    if (redirectUri !== expectedRedirect) return 'This application is not allowed to receive sign-ins at that address.'
    if (!state) return 'The sign-in request is missing its state parameter.'

    return null
  }

  const invalid = (message) => page('Invalid request · FernID', `
<div class="brand"><span aria-hidden="true">F</span>FernID</div>
<p class="error" role="alert" data-test="sso-invalid-request">${esc(message)}</p>
<p class="fine">Go back to the application and try signing in again.</p>`, 400)

  app.get('/', (req, res) => send(res, page('FernID', '<div class="brand"><span aria-hidden="true">F</span>FernID</div><p class="sub">Single sign-on for Fernhill Outfitters.</p>')))

  app.get('/authorize', (req, res) => {
    const problem = checkRequest(req.query)

    if (problem) return send(res, invalid(problem))

    send(res, loginForm({ clientId: req.query.client_id, redirectUri: req.query.redirect_uri, state: req.query.state }))
  })

  app.post('/authorize', express.urlencoded({ extended: false }), (req, res) => {
    const body = req.body ?? {}
    const problem = checkRequest(body)

    if (problem) return send(res, invalid(problem))

    const back = new URL(body.redirect_uri)

    if (body.action === 'cancel') {
      back.searchParams.set('error', 'access_denied')
      back.searchParams.set('state', body.state)

      return res.redirect(302, back.toString())
    }

    const email = String(body.email ?? '').trim()
    const password = String(body.password ?? '')

    if (!email || !password) {
      return send(res, loginForm({ clientId: body.client_id, redirectUri: body.redirect_uri, state: body.state, email, error: 'Enter your email and password.' }))
    }

    const user = findUserByEmail(email)

    if (!user || user.password !== password) {
      return send(res, loginForm({ clientId: body.client_id, redirectUri: body.redirect_uri, state: body.state, email, error: 'Incorrect email or password.' }))
    }

    if (isLocked(user)) {
      return send(res, loginForm({ clientId: body.client_id, redirectUri: body.redirect_uri, state: body.state, email, error: 'This account is locked. Reset your password on Fernhill to unlock it.' }))
    }

    back.searchParams.set('code', issueCode(user))
    back.searchParams.set('state', body.state)
    res.redirect(302, back.toString())
  })

  app.use((req, res) => send(res, page('Not found · FernID', '<p>Page not found.</p>', 404)))

  return app
}
