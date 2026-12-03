// Loaded as the main script of the Electron binary Cypress ships.
// It follows the desktop startup order: append the usual switches, then
// setRemoteDebuggingPort(), both before the app is ready.
process.env.NODE_PATH = process.env.CYPRESS_DEBUG_NODE_PATH
require('module').Module._initPaths()
require('tsx/cjs')

const fs = require('fs')
const { app, BrowserWindow } = require('electron')
const { appendElectronSwitches } = require(process.env.CYPRESS_APPEND_SWITCHES)
const { setRemoteDebuggingPort, getRemoteDebuggingPort } = require(process.env.CYPRESS_ELECTRON_APP)

appendElectronSwitches(app)

const writePortFile = (port) => {
  const fd = fs.openSync(process.env.CYPRESS_DEBUG_PORT_FILE, 'w', 0o600)

  fs.writeFileSync(fd, port ? String(port) : '')
  fs.closeSync(fd)
}

const main = async () => {
  if (process.env.CYPRESS_DEBUG_USER_DATA) {
    app.setPath('userData', process.env.CYPRESS_DEBUG_USER_DATA)
  }

  await setRemoteDebuggingPort()
  await app.whenReady()

  const port = await getRemoteDebuggingPort()
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  })

  await win.loadURL(process.env.CYPRESS_DEBUG_PAGE_URL)
  writePortFile(port)
  process.stdout.write('READY\n')
}

main().catch((err) => {
  process.stderr.write(`${err && err.stack ? err.stack : err}\n`)
  process.exit(1)
})
