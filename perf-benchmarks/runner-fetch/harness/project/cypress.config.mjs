import fs from 'node:fs'

const EVENTS = process.env.BENCH_EVENTS_FILE
const log = (o) => EVENTS && fs.appendFileSync(EVENTS, `${JSON.stringify(o)}\n`)
// The plugins child is forked by the server process (the Electron main
// process), so its parent's /proc stat is the server's CPU time.
const serverCpuMs = () => {
  const s = fs.readFileSync(`/proc/${process.ppid}/stat`, 'utf8')
  const f = s.slice(s.lastIndexOf(')') + 2).split(' ')

  return (Number(f[11]) + Number(f[12])) * 10
}

export default {
  video: false,
  screenshotOnRunFailure: false,
  e2e: {
    baseUrl: 'http://localhost:4455',
    supportFile: 'cypress/support/e2e.js',
    specPattern: 'cypress/e2e/**/*.cy.js',
    setupNodeEvents (on) {
      log({ e: 'plugins', t: Date.now(), ppid: process.ppid, parentCmd: fs.readFileSync(`/proc/${process.ppid}/cmdline`, 'utf8').split('\0')[0] })
      on('before:spec', (spec) => log({ e: 'before:spec', t: Date.now(), cpu: serverCpuMs(), spec: spec.relative }))
      on('after:spec', (spec, results) => log({ e: 'after:spec', t: Date.now(), cpu: serverCpuMs(), spec: spec.relative, failures: results?.stats?.failures }))
      on('after:run', (results) => log({ e: 'after:run', t: Date.now(), cpu: serverCpuMs(), version: results.cypressVersion, browser: `${results.browserName} ${results.browserVersion}`, runs: results.runs.map((r) => ({ spec: r.spec.relative, stats: r.stats })) }))
      on('task', { perf (data) { log({ e: 'perf', t: Date.now(), ...data }); return null } })
    },
  },
}
