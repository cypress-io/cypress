// One cgroup (v1 cpuacct + memory) per measured run. Every process the tool
// starts — Electron, the plugins child, Xvfb, every Chrome process, Playwright
// workers — inherits it, so cpuacct.usage is the exact CPU time of the whole
// tree, including processes that have already exited.
import fs from 'node:fs'
import { sleep } from './sys.mjs'

const CG = '/sys/fs/cgroup'

export class RunCgroup {
  constructor (id) {
    this.cpuDir = `${CG}/cpuacct/bench/${id}`
    this.memDir = `${CG}/memory/bench/${id}`
  }

  // A group left behind by an interrupted harness would carry stale counters,
  // so an existing group with this id is emptied and removed first.
  async create () {
    if (fs.existsSync(this.cpuDir) || fs.existsSync(this.memDir)) await this.destroy()
    fs.mkdirSync(this.cpuDir, { recursive: true })
    fs.mkdirSync(this.memDir, { recursive: true })
    if (this.cpuNs() !== 0) throw new Error(`cgroup ${this.cpuDir} did not start at zero`)

    return this
  }

  // `sh` joins the cgroup, then execs the real command in its place, so the
  // command and all its descendants are accounted from their first instruction.
  wrap (cmd, args) {
    return {
      cmd: 'sh',
      args: ['-c', `echo $$ > ${this.cpuDir}/cgroup.procs && echo $$ > ${this.memDir}/cgroup.procs && exec "$@"`, 'sh', cmd, ...args],
    }
  }

  cpuNs () {
    return Number(fs.readFileSync(`${this.cpuDir}/cpuacct.usage`, 'utf8'))
  }

  cpuStat () {
    const out = {}

    for (const line of fs.readFileSync(`${this.cpuDir}/cpuacct.stat`, 'utf8').trim().split('\n')) {
      const [k, v] = line.split(' ')

      out[k] = Number(v) / 100
    }

    return out
  }

  memMaxBytes () {
    return Number(fs.readFileSync(`${this.memDir}/memory.max_usage_in_bytes`, 'utf8'))
  }

  pids () {
    try {
      return fs.readFileSync(`${this.cpuDir}/cgroup.procs`, 'utf8').split('\n').filter(Boolean).map(Number)
    } catch {
      return []
    }
  }

  kill (signal = 'SIGKILL') {
    const pids = this.pids()

    for (const pid of pids) {
      try {
        process.kill(pid, signal)
      } catch {}
    }

    return pids.length
  }

  async destroy () {
    for (let i = 0; i < 50 && this.pids().length; i++) {
      this.kill('SIGKILL')
      await sleep(100)
    }

    for (const dir of [this.cpuDir, this.memDir]) {
      try {
        fs.rmdirSync(dir)
      } catch {}
    }
  }
}
