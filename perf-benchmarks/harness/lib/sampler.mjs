// Samples a run's cgroup while it runs:
// - cumulative CPU every 250 ms, for a utilisation timeline;
// - summed PSS of every process every 1 s, for peak memory;
// - every new process's command line, to find Chrome browser processes, their
//   exact start time (from /proc, independent of when we noticed them) and the
//   remote debugging port Cypress gave them.
import { procStartEpochMs, readCmdline, readPssKb } from './sys.mjs'

export class Sampler {
  constructor (cgroup, { chromePath }) {
    this.cg = cgroup
    this.chromePath = chromePath
    this.cpu = []
    this.mem = []
    this.seen = new Map()
    this.chromeMains = []
    this.maxProcs = 0
    this.tick = 0
  }

  start () {
    this.timer = setInterval(() => this.sample(), 250)
    this.sample()

    return this
  }

  sample () {
    const t = Date.now()

    try {
      this.cpu.push([t, this.cg.cpuNs()])
    } catch {}

    const pids = this.cg.pids()

    this.maxProcs = Math.max(this.maxProcs, pids.length)

    for (const pid of pids) {
      // A process caught between fork and exec still shows its parent's
      // command line, so a pid keeps being re-read for its first 2 s before
      // its identity is taken as final. Chrome mains are recorded once.
      const prev = this.seen.get(pid)

      if (prev && (prev.chrome || t - prev.firstMs > 2000)) continue

      const argv = readCmdline(pid)

      this.seen.set(pid, { argv0: argv ? argv[0] : null, firstMs: prev ? prev.firstMs : t, chrome: false })
      if (!argv || !argv[0]) continue

      const isChrome = argv[0] === this.chromePath || argv[0].endsWith(`/${this.chromePath.split('/').slice(-2).join('/')}`)

      // Cypress runs `<chrome> --version` to identify a `--browser` path; that
      // ~30 ms probe is not the browser it launches.
      const isProbe = argv.includes('--version')

      if (isChrome && !isProbe && !argv.some((a) => a.startsWith('--type='))) {
        let startMs = null

        try {
          startMs = procStartEpochMs(pid)
        } catch {}

        const portArg = argv.find((a) => a.startsWith('--remote-debugging-port='))

        this.seen.get(pid).chrome = true
        this.chromeMains.push({
          pid,
          startMs,
          seenMs: t,
          debugPort: portArg ? Number(portArg.split('=')[1]) : null,
          pipe: argv.includes('--remote-debugging-pipe'),
          headless: argv.find((a) => a.startsWith('--headless')) ?? null,
          userDataDir: (argv.find((a) => a.startsWith('--user-data-dir=')) || '').split('=')[1] || null,
          argc: argv.length,
        })
      }
    }

    if (this.tick++ % 4 === 0) {
      let kb = 0

      for (const pid of pids) kb += readPssKb(pid)
      this.mem.push([t, kb, pids.length])
    }
  }

  stop () {
    clearInterval(this.timer)
    this.sample()
  }

  summary () {
    let peakCores = 0

    // Busiest second, from the 250 ms cumulative samples: for each sample i,
    // pair it with the latest sample j at least 1000 ms earlier, so every
    // window spans 1000–1250 ms regardless of timer jitter.
    for (let i = 0, j = 0; i < this.cpu.length; i++) {
      while (j + 1 < i && this.cpu[i][0] - this.cpu[j + 1][0] >= 1000) j++
      const dt = this.cpu[i][0] - this.cpu[j][0]

      if (dt >= 1000) peakCores = Math.max(peakCores, (this.cpu[i][1] - this.cpu[j][1]) / 1e6 / dt)
    }

    const peakPssKb = this.mem.reduce((m, s) => Math.max(m, s[1]), 0)

    return {
      peakCores: Number(peakCores.toFixed(3)),
      peakPssMb: Number((peakPssKb / 1024).toFixed(1)),
      maxProcs: this.maxProcs,
      processesSeen: this.seen.size,
      chromeMains: this.chromeMains,
    }
  }

  // 1-second CPU timeline (cores in use), compact enough to commit.
  timeline () {
    const out = []

    if (!this.cpu.length) return out
    const t0 = this.cpu[0][0]
    let j = 0

    for (let s = 1; ; s++) {
      const target = t0 + s * 1000

      if (target > this.cpu[this.cpu.length - 1][0]) break
      let i = j

      while (i < this.cpu.length - 1 && this.cpu[i + 1][0] <= target) i++
      out.push(Number(((this.cpu[i][1] - this.cpu[j][1]) / 1e6 / Math.max(1, this.cpu[i][0] - this.cpu[j][0])).toFixed(2)))
      j = i
    }

    return out
  }
}
