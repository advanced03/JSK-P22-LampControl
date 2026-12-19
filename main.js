const {
  app,
  BrowserWindow,
  ipcMain,
  shell,
  session,
  desktopCapturer,
  nativeTheme,
  screen,
  systemPreferences,
  powerMonitor,
  Tray,
  Menu,
  nativeImage,
} = require('electron')
const path = require('path')
const fs = require('fs')
const os = require('os')
const { pathToFileURL } = require('url')
app.commandLine.appendSwitch('enable-web-bluetooth')

const CONTROL_PAGE_URL = pathToFileURL(path.join(__dirname, 'control.html')).href
const PICKER_PAGE_URL = pathToFileURL(path.join(__dirname, 'picker.html')).href
const APP_PERMISSIONS = new Set(['display-capture', 'media'])

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * @param {unknown} value
 * @param {number} minimum
 * @param {number} maximum
 * @returns {value is string}
 */
function isBoundedString(value, minimum, maximum) {
  return typeof value === 'string' && value.length >= minimum && value.length <= maximum
}

/**
 * @param {unknown} screenId
 * @param {unknown} displayId
 * @returns {boolean}
 */
function isScreenSelection(screenId, displayId) {
  return isBoundedString(screenId, 1, 256) && isBoundedString(displayId, 0, 256)
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, string>}
 */
function isTrayLabels(value) {
  return isRecord(value) && Object.values(value).every((label) => (
    typeof label === 'string' && label.trim().length > 0 && label.length <= 128
  ))
}

/**
 * @param {unknown} value
 * @returns {value is {status:string,connected:boolean,running:boolean}}
 */
function isAppState(value) {
  return isRecord(value)
    && isBoundedString(value.status, 0, 512)
    && typeof value.connected === 'boolean'
    && typeof value.running === 'boolean'
}

// The lamp accepts one Bluetooth connection, so a second copy of the app can only get in the way.
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) app.quit()
app.on('second-instance', () => showWin())

// The app only ever shows its own local pages. Refuse to navigate anywhere else or to open new windows.
function isExpectedAppPage(contents, url) {
  let expectedUrl = null
  if (win && !win.isDestroyed() && contents === win.webContents) expectedUrl = CONTROL_PAGE_URL
  else if (picker && !picker.isDestroyed() && contents === picker.webContents) expectedUrl = PICKER_PAGE_URL
  if (!expectedUrl || typeof url !== 'string') return false
  try {
    return new URL(url).href === expectedUrl
  } catch {
    return false
  }
}

app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', (event, url) => {
    if (!isExpectedAppPage(contents, url)) event.preventDefault()
  })
})

// Mica / Acrylic backdrops need Windows 11 22H2 (build 22621); older systems get a solid Fluent background.
const MICA = process.platform === 'win32' && parseInt(os.release().split('.')[2] || '0', 10) >= 22621
const dark = () => nativeTheme.shouldUseDarkColors
const overlay = () => ({
  color: '#00000000',
  symbolColor: dark() ? '#ffffff' : '#1a1a1a',
  height: 40,
})
const solid = () => (MICA ? '#00000000' : dark() ? '#202020' : '#f3f3f3')

function env() {
  let accent = null
  try {
    accent = systemPreferences.getAccentColor() || null
  } catch (e) {
    // Accent color is unavailable on some platforms.
  }

  return { mica: MICA, accent, dark: dark() }
}

function pushEnv() {
  for (const window of BrowserWindow.getAllWindows()) {
    try {
      window.webContents.send('env', env())
      window.setTitleBarOverlay(overlay())
      if (!MICA) window.setBackgroundColor(solid())
    } catch (e) {
      // A window may close while the system theme is changing.
    }
  }
}

nativeTheme.on('updated', pushEnv)
try {
  systemPreferences.on('accent-color-changed', pushEnv)
} catch (e) {
  // Accent color change notifications are not supported on every platform.
}

function fluent(material, extra) {
  return Object.assign(
    {
      backgroundColor: solid(),
      titleBarStyle: 'hidden',
      titleBarOverlay: overlay(),
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    },
    MICA ? { backgroundMaterial: material } : {},
    extra,
  )
}

// ---- system tray (Ambilight): closing the window hides it so sync keeps running ----
let tray = null
let trayOn = false
let quitting = false
let shutdownRequested = false
let shutdownReady = false
let shutdownTimer = null
let appState = { status: 'Not connected', running: false, connected: false }
let trayLabels = {
  open: 'Open app',
  startSync: 'Start sync',
  stopSync: 'Stop sync',
  disconnect: 'Disconnect from lamp',
  connect: 'Open to connect',
  turnOn: 'Turn lamp on',
  turnOff: 'Turn lamp off',
  quit: 'Quit',
}

function showWin() {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function buildTray() {
  if (!trayOn) {
    if (tray) {
      tray.destroy()
      tray = null
    }
    return
  }

  if (!tray) {
    const icon = nativeImage.createFromPath(path.join(__dirname, 'icon.png'))
      .resize({ width: 32, height: 32 })
    tray = new Tray(icon)
    tray.on('click', showWin)
  }

  tray.setToolTip('JSK-P22 Lamp Control: ' + appState.status)
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: trayLabels.open, click: showWin },
    {
      label: appState.running ? trayLabels.stopSync : trayLabels.startSync,
      enabled: appState.connected,
      click: () => win && win.webContents.send('tray-sync-toggle'),
    },
    { type: 'separator' },
    {
      label: appState.connected ? trayLabels.disconnect : trayLabels.connect,
      click: () => {
        if (!appState.connected) showWin()
        else if (win) win.webContents.send('tray-toggle')
      },
    },
    { type: 'separator' },
    {
      label: trayLabels.turnOn,
      enabled: appState.connected && !appState.running, // the lamp color belongs to Ambilight while it syncs
      click: () => win && win.webContents.send('tray-power', true),
    },
    {
      label: trayLabels.turnOff,
      enabled: appState.connected && !appState.running, // the lamp color belongs to Ambilight while it syncs
      click: () => win && win.webContents.send('tray-power', false),
    },
    { type: 'separator' },
    {
      label: trayLabels.quit,
      click: () => {
        quitting = true
        app.quit()
      },
    },
  ]))
}

// The lamp chosen last time, remembered across restarts so auto-reconnect can pick it without a window.
const lastLampFile = () => path.join(app.getPath('userData'), 'last-lamp.json')
function loadLastLamp() {
  try {
    return JSON.parse(fs.readFileSync(lastLampFile(), 'utf8')).id || null
  } catch (e) {
    return null
  }
}
function saveLastLamp(id) {
  try {
    fs.writeFileSync(lastLampFile(), JSON.stringify({ id }))
  } catch (e) {
    // Not being able to remember the lamp only disables silent reconnect.
  }
}
let autoPick = null // { id, callback, timer } while a silent reconnect is waiting for the lamp to show up

let win = null
let picker = null
let pickCb = null
let lastList = []
let selectedScreen = ''
let selectedDisplay = ''
// Set when a silent reconnect gave up; a chooser that still shows up afterwards belongs to that dead request
// and is cancelled instead of popping up a window, until a real Connect click asks for one again.
let staleAutoRequest = false

function finishGracefulShutdown() {
  if (shutdownReady) return
  shutdownReady = true
  clearTimeout(shutdownTimer)
  shutdownTimer = null
  app.quit()
}

function cancelPendingBluetoothSelection() {
  if (pickCb) {
    pickCb('')
    pickCb = null
  }
  if (picker && !picker.isDestroyed()) picker.close()
  if (autoPick) {
    clearTimeout(autoPick.timer)
    if (autoPick.callback) autoPick.callback('')
    autoPick = null
  }
}

function requestRendererShutdown() {
  if (shutdownRequested) return
  shutdownRequested = true
  shutdownTimer = setTimeout(finishGracefulShutdown, 5000)
  cancelPendingBluetoothSelection()

  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) {
    finishGracefulShutdown()
    return
  }

  const notifyRenderer = () => {
    if (shutdownReady) return
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) {
      finishGracefulShutdown()
      return
    }
    try {
      win.webContents.send('app-shutdown')
    } catch (error) {
      console.warn('Could not notify the renderer to shut down cleanly.', error)
      finishGracefulShutdown()
    }
  }

  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', notifyRenderer)
  } else {
    notifyRenderer()
  }
}

app.on('before-quit', (event) => {
  quitting = true
  if (shutdownReady) return
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) {
    shutdownReady = true
    return
  }
  event.preventDefault()
  requestRendererShutdown()
})

function sendDevices() {
  if (!picker) return
  const devices = lastList.map((device) => ({
    id: device.deviceId,
    name: device.deviceName || '',
  }))
  picker.webContents.send('devices', devices)
}

function openPicker() {
  if (picker) return
  picker = new BrowserWindow(fluent('acrylic', {
    width: 400,
    height: 500,
    minWidth: 320,
    minHeight: 360,
    parent: win,
    modal: true,
    resizable: true,
    minimizable: false,
    maximizable: false,
    title: 'Choose your lamp',
  }))
  picker.loadFile('picker.html')
  picker.webContents.on('did-finish-load', sendDevices)
  picker.on('closed', () => {
    picker = null
    if (pickCb) {
      pickCb('')
      pickCb = null
    }
  })
}

function createWindow() {
  win = new BrowserWindow(fluent('mica', {
    width: 1000,
    height: 740,
    minWidth: 360,
    minHeight: 480,
    title: 'JSK-P22 Lamp Control',
    icon: path.join(__dirname, 'icon.png'),
  }))
  // Without this, hiding to the tray would block Windows from shutting down or signing out.
  win.on('session-end', () => {
    quitting = true
  })
  win.on('close', (event) => {
    if (trayOn && !quitting) {
      event.preventDefault()
      win.hide()
    } else if (!shutdownReady) {
      event.preventDefault()
      app.quit()
    }
  })
  win.on('closed', () => {
    win = null
  })
  win.loadFile('control.html')
  win.webContents.on('select-bluetooth-device', (event, devices, callback) => {
    event.preventDefault()
    lastList = devices
    if (!autoPick && staleAutoRequest) {
      callback('')
      return
    }
    if (autoPick) {
      const wanted = autoPick.id
      if (devices.some((device) => device.deviceId === wanted)) {
        clearTimeout(autoPick.timer)
        autoPick = null
        callback(wanted)
      } else {
        autoPick.callback = callback // keep waiting; the event repeats as new devices are discovered
      }
      return
    }
    pickCb = callback
    openPicker()
    sendDevices()
  })
}

// Both windows load the same preload script, so each channel checks which window it came from.
const fromMainWindow = (event) => !!win && !win.isDestroyed()
  && !win.webContents.isDestroyed() && event.sender === win.webContents
const fromPicker = (event) => !!picker && !picker.isDestroyed()
  && !picker.webContents.isDestroyed() && event.sender === picker.webContents

app.whenReady().then(() => {
  if (!gotLock) return
  const defaultSession = session.defaultSession
  async function getScreenSources() {
    return desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 1, height: 1 },
    })
  }

  // Permissions are limited to the exact app documents, not arbitrary local file URLs.
  defaultSession.setPermissionCheckHandler((webContents, permission, _origin, details) => (
    APP_PERMISSIONS.has(permission)
      && !!webContents
      && isExpectedAppPage(webContents, (details && details.requestingUrl) || webContents.getURL())
  ))
  defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => (
    callback(APP_PERMISSIONS.has(permission)
      && isExpectedAppPage(webContents, (details && details.requestingUrl) || webContents.getURL()))
  ))
  defaultSession.setDevicePermissionHandler((details) => {
    if (!win || win.isDestroyed() || !isExpectedAppPage(win.webContents, win.webContents.getURL())) return false
    const origin = details && details.origin
    return origin === 'file://' || origin === 'null' || isExpectedAppPage(win.webContents, origin)
  })

  ipcMain.handle('env', (event) => {
    if (!fromMainWindow(event) && !fromPicker(event)) throw new Error('Environment data is only available to app windows.')
    return env()
  })
  ipcMain.handle('open-bluetooth-settings', async (event) => {
    if (!fromMainWindow(event) && !fromPicker(event)) throw new Error('Bluetooth settings are only available to app windows.')
    await shell.openExternal('ms-settings:bluetooth')
  })
  ipcMain.on('choose', (event, deviceId) => {
    if (!fromPicker(event)) return
    // Only a device from the list that was shown, or '' to cancel.
    const chosen = (deviceId === '' || isBoundedString(deviceId, 1, 256))
      && lastList.some((device) => device.deviceId === deviceId)
      ? deviceId
      : ''
    if (chosen) saveLastLamp(chosen)
    if (pickCb) {
      pickCb(chosen)
      pickCb = null
    }
    if (picker) {
      picker.close()
    }
  })

  ipcMain.handle('screens', async (event) => {
    if (!fromMainWindow(event)) throw new Error('Display enumeration is only available to the main window.')
    const sources = await getScreenSources()
    const displaysById = new Map(
      screen.getAllDisplays().map((display) => [String(display.id), display]),
    )

    return sources.map((source, index) => {
      const display = displaysById.get(source.display_id)
      const name = (source.name || `Display ${index + 1}`)
        .replace(/:\s*\d+\s*x\s*\d+\s*$/i, '')
      if (!display) {
        return { id: source.id, displayId: source.display_id || '', label: name }
      }

      const width = Math.round(display.bounds.width * display.scaleFactor)
      const height = Math.round(display.bounds.height * display.scaleFactor)
      return { id: source.id, displayId: source.display_id || '', label: `${name} (${width} × ${height})` }
    })
  })

  ipcMain.handle('capture-source', async (event) => {
    if (!fromMainWindow(event)) throw new Error('Screen capture is only available in the main window.')
    const sources = await getScreenSources()
    const source = (selectedDisplay && sources.find(({ display_id: displayId }) => displayId === selectedDisplay))
      || sources.find(({ id }) => id === selectedScreen)
      || sources[0]
    if (!source) {
      throw new Error('No screen capture source is available.')
    }
    selectedScreen = source.id
    return source.id
  })

  // Silent reconnect: run the renderer's connect with a simulated user gesture (Web Bluetooth requires one)
  // while the chooser handler above auto-selects the remembered lamp.
  ipcMain.handle('auto-connect', async (event) => {
    if (!fromMainWindow(event)) throw new Error('Automatic connection is only available to the main window.')
    const id = loadLastLamp()
    if (!id || !win || autoPick) return { attempted: false, connected: false }
    staleAutoRequest = false
    autoPick = {
      id,
      callback: null,
      timer: setTimeout(() => {
        if (autoPick) {
          if (autoPick.callback) autoPick.callback('') // cancel the request: the lamp was not found nearby
          autoPick = null
        }
      }, 12000),
    }
    let timeout = null
    try {
      const connected = await Promise.race([
        win.webContents.executeJavaScript('window.lampControl.connectAuto()', true),
        new Promise((resolve) => {
          timeout = setTimeout(() => resolve(false), 15000)
        }),
      ])
      return { attempted: true, connected: !!connected }
    } catch (e) {
      return { attempted: true, connected: false }
    } finally {
      clearTimeout(timeout)
      if (autoPick) {
        // Gave up without the lamp being picked: remember that a late chooser must not open a window.
        staleAutoRequest = true
        clearTimeout(autoPick.timer)
        autoPick = null
      }
    }
  })

  ipcMain.on('tray', (event, enabled) => {
    if (!fromMainWindow(event) || typeof enabled !== 'boolean') return
    trayOn = enabled
    buildTray()
  })
  ipcMain.on('tray-labels', (event, labels) => {
    if (!fromMainWindow(event) || !isTrayLabels(labels)) return
    // Keep only known labels with text values; a bad value would make the tray menu fail to build.
    for (const key of Object.keys(trayLabels)) {
      if (typeof labels[key] === 'string' && labels[key].trim() && labels[key].length <= 128) {
        trayLabels[key] = labels[key]
      }
    }
    if (tray) buildTray()
  })
  ipcMain.on('state', (event, state) => {
    if (!fromMainWindow(event) || !isAppState(state)) return
    appState = {
      status: state.status,
      connected: state.connected,
      running: state.running,
    }
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.setBackgroundThrottling(!appState.running)
    }
    if (tray) buildTray()
  })
  ipcMain.on('setScreen', (event, screenId, displayId) => {
    if (!fromMainWindow(event)) return
    if (!isScreenSelection(screenId, displayId)) {
      console.warn('Ignored an invalid screen selection.')
      return
    }
    selectedScreen = screenId
    selectedDisplay = displayId
  })
  ipcMain.on('manual-pick', (event) => {
    if (!fromMainWindow(event)) return
    staleAutoRequest = false
  })
  ipcMain.on('app-shutdown-complete', (event) => {
    if (!fromMainWindow(event) || !shutdownRequested) return
    finishGracefulShutdown()
  })

  createWindow()

  // Screen capture can die silently when the PC sleeps or a display changes; tell the renderer to recover.
  const toWindow = (channel) => {
    if (win && !win.isDestroyed()) win.webContents.send(channel)
  }
  powerMonitor.on('resume', () => toWindow('resume'))
  powerMonitor.on('lock-screen', () => toWindow('lock'))
  powerMonitor.on('unlock-screen', () => toWindow('unlock'))
  screen.on('display-added', () => toWindow('display-changed'))
  screen.on('display-removed', () => toWindow('display-changed'))
  screen.on('display-metrics-changed', (_event, _display, changedMetrics) => {
    if (changedMetrics.some((metric) => metric !== 'workArea')) toWindow('display-changed')
  })
})

app.on('window-all-closed', () => app.quit())
app.on('will-quit', () => {
  clearTimeout(shutdownTimer)
  shutdownTimer = null
  cancelPendingBluetoothSelection()
  if (tray) {
    tray.destroy()
    tray = null
  }
})
