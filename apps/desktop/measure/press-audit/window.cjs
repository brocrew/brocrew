const {app, BrowserWindow} = require('electron')
const {appendFileSync} = require('node:fs')
const {join, resolve} = require('node:path')
app.setPath('userData', process.env.PRESS_DATA)
app.disableHardwareAcceleration()
app.disableDomainBlockingFor3DAPIs()
const note = (...parts) => appendFileSync(join(process.env.RUNNER_TEMP, 'press-evidence', 'boot.log'), parts.join(' ') + '\n')
const observe = (window) => {
  const contents = window.webContents
  contents.on('console-message', (_event, code, message) => note('console', typeof code === 'number' ? message : JSON.stringify(code)))
  contents.on('preload-error', (_event, file, error) => note('preload', file, error.stack))
  contents.on('did-fail-load', (_event, code, description, url) => note('load failed', code, description, url))
  contents.on('did-finish-load', () => note('loaded', contents.getURL()))
  contents.on('ipc-message', (_event, channel, ...payload) => {
    if (channel.startsWith('__ELECTRON_LOG')) note('renderer-log', JSON.stringify(payload))
  })
}
app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false, width: 1440, height: 1000,
    webPreferences: { preload: join(__dirname, 'preload.cjs'), sandbox: false, contextIsolation: true },
  })
  observe(window)
  await window.loadFile(resolve(__dirname, '../../out/renderer/index.html'))
  const recovery = new BrowserWindow({
    show: false, width:1440, height:1000,
    webPreferences:{preload:join(__dirname,'preload.cjs'),sandbox:false,contextIsolation:true},
  })
  observe(recovery)
  await recovery.loadFile(resolve(__dirname,'../../out/renderer/recovery.html'))
}).catch((error) => { note(error.stack); app.exit(1) })
