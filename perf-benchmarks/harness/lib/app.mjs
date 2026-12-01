// Starts and stops Fernhill Outfitters backends. The app runs outside every
// measured cgroup, so its CPU is never charged to the test tool (it is tracked
// separately so it isn't mistaken for outside interference). Each run gets
// freshly started backends, so no server-side state or memory growth carries
// over between runs.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import { APP_DIST, APP_SERVER } from '../config.mjs'
import { sleep } from './sys.mjs'

function portInUse (port) {
  return new Promise((resolve) => {
    const s = net.connect({ port, host: '127.0.0.1' })

    s.once('connect', () => {
      s.destroy()
      resolve(true)
    })
    s.once('error', () => resolve(false))
  })
}

export async function startBackends ({ basePort, count = 1, logDir }) {
  const procs = []
  const stopAll = async () => {
    for (const { child } of procs) {
      try {
        child.kill('SIGTERM')
      } catch {}
    }
    await sleep(200)
    for (const { child } of procs) {
      try {
        child.kill('SIGKILL')
      } catch {}
    }
  }

  try {
    for (let i = 0; i < count; i++) {
      const port = basePort + 2 * i

      // A server already answering on these ports would silently stand in for
      // ours, with whatever state it has; refuse instead.
      for (const p of [port, port + 1]) {
        if (await portInUse(p)) throw new Error(`port ${p} is already in use`)
      }

      const out = fs.openSync(`${logDir}/app-${port}.log`, 'a')
      const child = spawn(process.execPath, [APP_SERVER, '--port', String(port), '--sso-port', String(port + 1), '--dist', APP_DIST], {
        stdio: ['ignore', out, out],
      })
      const entry = { port, child, exited: false }

      child.on('exit', () => {
        entry.exited = true
      })
      procs.push(entry)
    }

    for (const entry of procs) {
      await waitForHttp(`http://localhost:${entry.port}/api/config`, entry)
      await waitForHttp(`http://127.0.0.1:${entry.port + 1}/authorize?client_id=fernhill&redirect_uri=${encodeURIComponent(`http://localhost:${entry.port}/sso/callback`)}&state=probe`, entry)
    }
  } catch (err) {
    await stopAll()
    throw err
  }

  return {
    ports: procs.map((p) => p.port),
    pids: procs.map((p) => p.child.pid),
    stop: stopAll,
  }
}

async function waitForHttp (url, entry, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    if (entry.exited) throw new Error(`backend on port ${entry.port} exited before it was ready`)
    try {
      const res = await fetch(url)

      if (res.status < 500) return
    } catch {}
    await sleep(50)
  }

  throw new Error(`backend did not answer ${url}`)
}
