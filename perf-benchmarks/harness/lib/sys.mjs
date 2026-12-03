// Linux process and CPU utilities for the harness.
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const CLK_TCK = 100

// /proc/<pid>/stat gives a process's start in clock ticks since boot. Boot time
// in epoch ms is derived from /proc/uptime (10 ms resolution) rather than the
// whole-second `btime`, so converted start times are accurate to about 10 ms.
function measureBootEpochMs () {
  const samples = []

  for (let i = 0; i < 5; i++) {
    const before = Date.now()
    const uptimeSec = Number(fs.readFileSync('/proc/uptime', 'utf8').split(' ')[0])
    const after = Date.now()

    samples.push((before + after) / 2 - uptimeSec * 1000)
  }
  samples.sort((a, b) => a - b)

  return samples[2]
}

export const BOOT_EPOCH_MS = measureBootEpochMs()

export function readProcStat (pid) {
  const raw = fs.readFileSync(`/proc/${pid}/stat`, 'utf8')
  // The command name can contain spaces and parens; fields resume after the last ')'.
  const rest = raw.slice(raw.lastIndexOf(')') + 2).split(' ')

  return {
    ppid: Number(rest[1]),
    utime: Number(rest[11]),
    stime: Number(rest[12]),
    startTicks: Number(rest[19]),
  }
}

export function procStartEpochMs (pid) {
  return BOOT_EPOCH_MS + (readProcStat(pid).startTicks * 1000) / CLK_TCK
}

// Chrome rewrites its own process title once it starts, which turns
// /proc/<pid>/cmdline from NUL-separated arguments into one space-joined
// string ("/path/chrome --type=renderer --foo …"). Both forms are returned as
// an argument array; the paths involved here contain no spaces.
export function readCmdline (pid) {
  try {
    const args = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean)

    if (args.length === 1 && args[0].includes(' --')) return args[0].split(/ (?=--)/)

    return args
  } catch {
    return null
  }
}

// Proportional set size: shared pages are split between the processes that map
// them, so summing PSS over a process tree doesn't double-count Chrome's or
// Electron's shared libraries the way summing RSS would.
export function readPssKb (pid) {
  try {
    const m = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8').match(/^Pss:\s+(\d+) kB/m)

    return m ? Number(m[1]) : 0
  } catch {
    return 0
  }
}

function readCpuTotals () {
  const line = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0]
  const v = line.trim().split(/\s+/).slice(1).map(Number)
  const idle = v[3] + v[4]
  const total = v.reduce((a, b) => a + b, 0)

  return { idle, total }
}

// Blocks until the whole machine is at least `threshold` idle over `windowMs`,
// so no run starts while something else (a previous run's stragglers, an
// install, another job) is still using CPU.
export async function waitForIdle ({ threshold = 0.9, windowMs = 3000, timeoutMs = 15 * 60 * 1000, log = () => {} } = {}) {
  const deadline = Date.now() + timeoutMs
  let lastIdle = 0

  while (Date.now() < deadline) {
    const a = readCpuTotals()

    await sleep(windowMs)
    const b = readCpuTotals()

    lastIdle = (b.idle - a.idle) / Math.max(1, b.total - a.total)
    if (lastIdle >= threshold) {
      return lastIdle
    }

    log(`waiting for idle CPU (${(lastIdle * 100).toFixed(1)}% idle)`)
  }

  throw new Error(`machine never became idle (last ${(lastIdle * 100).toFixed(1)}% idle)`)
}

export function listProcesses () {
  const out = execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })

  return out.split('\n').filter(Boolean).map((l) => {
    const m = l.trim().match(/^(\d+)\s+(.*)$/)

    return { pid: Number(m[1]), args: m[2] }
  })
}

// Kills leftovers from earlier runs before a measured run starts: anything
// still in a benchmark cgroup, plus (by command line) Cypress binaries, Chrome
// for Testing, Playwright, app backends and Xvfb. Measured runs bring their own
// display, so no Xvfb should be alive between runs. Only call this when nothing
// else on the machine is using these tools.
export function killStrays ({ log = () => {} } = {}) {
  const self = process.pid
  const victims = new Set()

  for (const ctl of ['cpuacct', 'memory']) {
    const root = `/sys/fs/cgroup/${ctl}/bench`

    if (!fs.existsSync(root)) continue
    for (const d of fs.readdirSync(root)) {
      try {
        for (const pid of fs.readFileSync(`${root}/${d}/cgroup.procs`, 'utf8').split('\n').filter(Boolean)) victims.add(Number(pid))
      } catch {}
    }
  }

  const patterns = [/\/\.cache\/Cypress\//, /\/cft-\d+[^/]*\/chrome/, /@playwright\/test\/cli\.js|playwright\/cli\.js/, /node_modules\/\.bin\/cypress/, /node_modules\/cypress\/bin/, /chrome-headless-shell/, /perf-benchmarks\/app\/server\/index\.mjs/, /(^|\/)Xvfb\b/]

  for (const p of listProcesses()) {
    if (patterns.some((re) => re.test(p.args))) victims.add(p.pid)
  }
  victims.delete(self)

  for (const pid of victims) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
  if (victims.size) log(`killed ${victims.size} stray processes`)

  return victims.size
}

export function sha256File (file) {
  return execFileSync('sha256sum', [file], { encoding: 'utf8' }).split(' ')[0]
}

export function sha256Dir (dir) {
  return execFileSync('bash', ['-c', `cd ${JSON.stringify(dir)} && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum`], { encoding: 'utf8' }).split(' ')[0]
}
