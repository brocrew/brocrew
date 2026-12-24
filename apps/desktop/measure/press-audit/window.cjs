const {app, BrowserWindow} = require('electron')
const {join, resolve} = require('node:path')
app.setPath('userData', process.env.PRESS_DATA)
app.disableHardwareAcceleration()
app.disableDomainBlockingFor3DAPIs()
app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false, width: 1440, height: 1000,
    webPreferences: { preload: join(__dirname, 'preload.cjs'), sandbox: false, contextIsolation: true },
  })
  await window.loadFile(resolve(__dirname, '../../out/renderer/index.html'))
}).catch((error) => { console.error(error); app.exit(1) })
