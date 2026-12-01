// Starts and stops Fernhill Outfitters backends. The app runs outside every
// measured cgroup, so its CPU is never charged to the test tool. Each run gets
// freshly started backends, so no server-side state or memory growth carries
// over between runs.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { APP_DIST, APP_SERVER } from '../config.mjs'
import { sleep } from './sys.mjs'

export async function startBackends ({ basePort, count = 1, logDir }) {
  const procs = []

  for (let i = 0; i < count; i++) {
    const port = basePort + 2 * i
    const out = fs.openSync(`${logDir}/app-${port}.log`, 'a')
    const child = spawn(process.execPath, [APP_SERVER, '--port', String(port), '--sso-port', String(port + 1), '--dist', APP_DIST], {
      stdio: ['ignore', out, out],
      detached: false,
    })

    procs.push({ port, child })
  }

  for (const { port } of procs) {
    await waitForHttp(`http://localhost:${port}/api/config`)
    await waitForHttp(`http://127.0.0.1:${port + 1}/authorize?client_id=fernhill&redirect_uri=${encodeURIComponent(`http://localhost:${port}/sso/callback`)}&state=probe`)
  }

  return {
    ports: procs.map((p) => p.port),
    async stop () {
      for (const { child } of procs) child.kill('SIGTERM')
      await sleep(200)
      for (const { child } of procs) {
        try {
          child.kill('SIGKILL')
        } catch {}
      }
    },
  }
}

async function waitForHttp (url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)

      if (res.status < 500) return
    } catch {}
    await sleep(50)
  }

  throw new Error(`backend did not answer ${url}`)
}
