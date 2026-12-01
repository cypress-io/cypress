// Runs one command inside its own cgroup and records everything the analysis
// needs: spawn and end times, exit status, CPU, memory and Chrome processes.
//
// Run-mode commands end when the tool exits. Open-mode commands are driven by a
// `controller` and end when it returns; the measurement window closes at that
// moment, before the harness tears the tool down.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { RunCgroup } from './cgroup.mjs'
import { Sampler } from './sampler.mjs'
import { sleep } from './sys.mjs'

// Variables that would change how a tool behaves, or that leak in from the
// host agent, are removed before every run; scenarios add back what they need.
const STRIP_ENV = [/^CYPRESS_/, /^ELECTRON_/, /^DISPLAY$/, /^NODE_OPTIONS$/, /^DEBUG$/, /^PW_/, /^PLAYWRIGHT_/, /^BENCH_/, /^FH_/, /^CI$/, /^npm_/]

export function cleanEnv (extra = {}) {
  const env = {}

  for (const [k, v] of Object.entries(process.env)) {
    if (!STRIP_ENV.some((re) => re.test(k))) env[k] = v
  }

  return { ...env, ...extra }
}

export async function runMeasured ({ id, dir, cmd, args, cwd, env, chromePath, controller, timeoutMs = 45 * 60 * 1000, lingerMs = 3000 }) {
  fs.mkdirSync(dir, { recursive: true })
  const cg = new RunCgroup(id).create()
  const sampler = new Sampler(cg, { chromePath })
  const outFd = fs.openSync(`${dir}/stdout.log`, 'w')
  const errFd = fs.openSync(`${dir}/stderr.log`, 'w')
  const wrapped = cg.wrap(cmd, args)

  sampler.start()
  const spawnMs = Date.now()
  const child = spawn(wrapped.cmd, wrapped.args, { cwd, env, stdio: ['ignore', outFd, errFd] })
  const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal, t: Date.now() })))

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
        controller({ spawnMs, sampler, cgroup: cg, dir, exited }),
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
    exit: exit ? { code: exit.code, signal: exit.signal, t: exit.t } : null,
    timedOut,
    cpuSec: Number((cpuNsAtEnd / 1e9).toFixed(3)),
    cpuUserSec: cpuStat.user,
    cpuSystemSec: cpuStat.system,
    cgroupMemMaxMb: memMaxMb,
    leftoverProcs: leftover,
    sampler: sampler.summary(),
    cpuTimeline: sampler.timeline(),
    controllerResult,
    controllerError,
  }
}
