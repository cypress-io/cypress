// Runs one command inside its own cgroup and records everything the analysis
// needs: spawn and end times, exit status, CPU, memory, Chrome processes, and
// how much CPU anything *outside* the run used meanwhile.
//
// Run-mode commands end when the tool exits. Open-mode commands are driven by a
// `controller` and end when it returns; the measurement window closes at that
// moment, before the harness tears the tool down.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { RunCgroup } from './cgroup.mjs'
import { Sampler } from './sampler.mjs'
import { readProcStat, sleep } from './sys.mjs'

// Every measured run gets this environment and nothing else from the host, so
// no host or agent variable can change how a tool behaves. (Cypress 16 changes
// open-mode behaviour when it detects a coding agent from variables such as
// CLAUDECODE or AI_AGENT, which this container sets.) Proxy and CA variables
// stay so the tools reach the network the way a connected machine would; the
// app's own hosts are in NO_PROXY.
const ALLOW = ['HOME', 'USER', 'LOGNAME', 'LANG', 'LANGUAGE', 'LC_ALL', 'LC_CTYPE', 'TZ', 'SHELL', 'TMPDIR',
  'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE']
const PATH = '/opt/node22/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'

export function cleanEnv (extra = {}) {
  const env = { PATH }

  for (const k of ALLOW) if (process.env[k] != null) env[k] = process.env[k]

  return { ...env, ...extra }
}

// Whole-machine busy time, in seconds of CPU, from /proc/stat.
function machineBusySec () {
  const v = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0].trim().split(/\s+/).slice(1).map(Number)
  const total = v.reduce((a, b) => a + b, 0)

  return (total - v[3] - v[4]) / 100
}

function pidsCpuSec (pids) {
  let s = 0

  for (const pid of pids) {
    try {
      const st = readProcStat(pid)

      s += (st.utime + st.stime) / 100
    } catch {}
  }

  return s
}

function selfCpuSec () {
  const u = process.cpuUsage()

  return (u.user + u.system) / 1e6
}

// Starts an Xvfb inside the run's cgroup, so the display server's work for a
// headed browser is charged to the run that uses it, as `cypress run`'s own
// Xvfb is. Returns once the display accepts connections.
async function startRunDisplay (cg, display) {
  const n = display.slice(1)
  const sock = `/tmp/.X11-unix/X${n}`

  fs.rmSync(sock, { force: true })
  fs.rmSync(`/tmp/.X${n}-lock`, { force: true })
  const w = cg.wrap('Xvfb', [display, '-screen', '0', '1920x1080x24', '-nolisten', 'tcp'])
  const child = spawn(w.cmd, w.args, { stdio: 'ignore' })

  for (let i = 0; i < 200 && !fs.existsSync(sock); i++) await sleep(25)
  if (!fs.existsSync(sock)) throw new Error(`Xvfb ${display} did not start`)

  return child
}

export async function runMeasured ({ id, dir, cmd, args, cwd, env, chromePath, controller, display, backendPids = [], timeoutMs = 45 * 60 * 1000, lingerMs = 3000 }) {
  fs.mkdirSync(dir, { recursive: true })
  const cg = await new RunCgroup(id).create()

  if (display) await startRunDisplay(cg, display)

  const sampler = new Sampler(cg, { chromePath })
  const outFd = fs.openSync(`${dir}/stdout.log`, 'w')
  const errFd = fs.openSync(`${dir}/stderr.log`, 'w')
  const wrapped = cg.wrap(cmd, args)

  // Baselines: anything the run's own Xvfb used while starting is excluded.
  const cpuNsBase = cg.cpuNs()
  const machineBase = machineBusySec()
  const backendBase = pidsCpuSec(backendPids)
  const selfBase = selfCpuSec()

  sampler.start()
  const spawnMs = Date.now()
  const child = spawn(wrapped.cmd, wrapped.args, { cwd, env, stdio: ['ignore', outFd, errFd] })
  const exited = new Promise((resolve) => {
    child.on('exit', (code, signal) => resolve({ code, signal, t: Date.now() }))
    child.on('error', (err) => resolve({ code: null, signal: null, t: Date.now(), error: String(err) }))
  })

  let exit = null
  let controllerResult = null
  let controllerError = null
  let timedOut = false
  let endMs
  let cpuNsAtEnd
  let timeoutTimer
  const timeout = new Promise((resolve) => {
    timeoutTimer = setTimeout(() => resolve('timeout'), timeoutMs)
  })

  if (controller) {
    try {
      controllerResult = await Promise.race([
        controller({ spawnMs, sampler, cgroup: cg, dir, exited, env }),
        timeout.then(() => {
          throw new Error('controller timed out')
        }),
      ])
    } catch (err) {
      controllerError = String(err?.stack || err)
    }

    endMs = Date.now()
    cpuNsAtEnd = cg.cpuNs()
    sampler.stop()
    try {
      child.kill('SIGTERM')
    } catch {}
    exit = await Promise.race([exited, sleep(5000).then(() => null)])
  } else {
    const first = await Promise.race([exited, timeout])

    if (first === 'timeout') {
      timedOut = true
      cg.kill('SIGKILL')
      exit = await exited
    } else {
      exit = first
    }

    // Give processes that outlive the main one (a browser closing, Xvfb) a
    // moment to finish on their own; their CPU belongs to the run.
    const lingerDeadline = Date.now() + lingerMs

    while (cg.pids().length && Date.now() < lingerDeadline) await sleep(50)
    endMs = exit.t
    cpuNsAtEnd = cg.cpuNs()
    sampler.stop()
  }

  clearTimeout(timeoutTimer)
  const wallSec = Math.max(0.001, (Date.now() - spawnMs) / 1000)
  const runCpuSec = (cpuNsAtEnd - cpuNsBase) / 1e9
  const backendSec = pidsCpuSec(backendPids) - backendBase
  const selfSec = selfCpuSec() - selfBase
  const foreignSec = machineBusySec() - machineBase - (cg.cpuNs() - cpuNsBase) / 1e9 - backendSec - selfSec
  const leftover = cg.pids().length
  const cpuStat = cg.cpuStat()
  const memMaxMb = Number((cg.memMaxBytes() / 1048576).toFixed(1))

  await cg.destroy()
  fs.closeSync(outFd)
  fs.closeSync(errFd)

  return {
    spawnMs,
    endMs,
    wallMs: endMs - spawnMs,
    exit: exit ? { code: exit.code, signal: exit.signal, t: exit.t, error: exit.error ?? null } : null,
    timedOut,
    cpuSec: Number(runCpuSec.toFixed(3)),
    cpuUserSec: cpuStat.user,
    cpuSystemSec: cpuStat.system,
    cgroupMemMaxMb: memMaxMb,
    backendCpuSec: Number(backendSec.toFixed(3)),
    harnessCpuSec: Number(selfSec.toFixed(3)),
    foreignCores: Number((foreignSec / wallSec).toFixed(3)),
    leftoverProcs: leftover,
    sampler: sampler.summary(),
    cpuTimeline: sampler.timeline(),
    controllerResult,
    controllerError,
  }
}
