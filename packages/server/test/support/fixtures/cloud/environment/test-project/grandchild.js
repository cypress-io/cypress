// eslint-disable-next-line no-console -- the spec reads the process id from stdout
console.log('grandchild', process.pid, process.ppid, process.env.GRANDCHILD_CYPRESS_API_URL)

const timeout = setTimeout(() => {

}, 1e9)

process.on('SIGTERM', () => {
  clearTimeout(timeout)
})
