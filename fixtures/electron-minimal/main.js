const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

if (process.env.SMOKE_TEST === '1') {
  const marker = path.join(os.tmpdir(), `source-to-app-fixture-${process.pid}.txt`)
  fs.writeFileSync(marker, 'smoke-ok\n')
  app.exit(0)
} else {
  app.whenReady().then(() => {
    const window = new BrowserWindow({ width: 480, height: 320 })
    window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<h1>source-to-app fixture</h1>'))
  })
}
