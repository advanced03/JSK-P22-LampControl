const { contextBridge, ipcRenderer } = require('electron')

/**
 * @typedef {{id:string,name:string}} DeviceInfo
 * @typedef {{id:string,displayId:string,label:string}} ScreenInfo
 * @typedef {{mica:boolean,accent:string|null,dark:boolean}} AppEnvironment
 * @typedef {{status:string,connected:boolean,running:boolean}} AppState
 */

/** @type {Set<() => void>} */
const subscriptions = new Set()

/**
 * Register an IPC event listener with an explicit teardown function.
 * @param {string} channel
 * @param {(event: import('electron').IpcRendererEvent, ...args: unknown[]) => void} listener
 * @returns {() => void}
 */
function subscribe(channel, listener) {
  ipcRenderer.on(channel, listener)
  let active = true
  const unsubscribe = () => {
    if (!active) return
    active = false
    ipcRenderer.removeListener(channel, listener)
    subscriptions.delete(unsubscribe)
  }
  subscriptions.add(unsubscribe)
  return unsubscribe
}

function cleanupSubscriptions() {
  for (const unsubscribe of subscriptions) unsubscribe()
}

if (typeof globalThis.addEventListener === 'function') {
  globalThis.addEventListener('unload', cleanupSubscriptions, { once: true })
}

contextBridge.exposeInMainWorld('api', {
  /** @param {(devices:DeviceInfo[])=>void} callback @returns {() => void} */
  onDevices(callback) {
    return subscribe('devices', (_event, devices) => callback(devices))
  },
  /** @param {string} deviceId */
  choose(deviceId) {
    ipcRenderer.send('choose', deviceId)
  },
  openBluetoothSettings() {
    return ipcRenderer.invoke('open-bluetooth-settings')
  },
  /** @returns {Promise<ScreenInfo[]>} */
  screens() {
    return ipcRenderer.invoke('screens')
  },
  /** @returns {Promise<string>} */
  captureSource() {
    return ipcRenderer.invoke('capture-source')
  },
  /** @param {string} screenId @param {string} displayId */
  setScreen(screenId, displayId) {
    ipcRenderer.send('setScreen', screenId, displayId)
  },
  manualPick() {
    ipcRenderer.send('manual-pick')
  },
  onLock(callback) {
    return subscribe('lock', () => callback())
  },
  onUnlock(callback) {
    return subscribe('unlock', () => callback())
  },
  setTray(enabled) {
    ipcRenderer.send('tray', enabled)
  },
  setTrayLabels(labels) {
    ipcRenderer.send('tray-labels', labels)
  },
  state(appState) {
    ipcRenderer.send('state', appState)
  },
  onTrayToggle(callback) {
    return subscribe('tray-toggle', () => callback())
  },
  onTraySyncToggle(callback) {
    return subscribe('tray-sync-toggle', () => callback())
  },
  onTrayPower(callback) {
    return subscribe('tray-power', (_event, enabled) => callback(enabled))
  },
  onAppShutdown(callback) {
    return subscribe('app-shutdown', () => callback())
  },
  appShutdownComplete() {
    ipcRenderer.send('app-shutdown-complete')
  },
  autoConnect() {
    return ipcRenderer.invoke('auto-connect')
  },
  onResume(callback) {
    return subscribe('resume', () => callback())
  },
  onDisplayChange(callback) {
    return subscribe('display-changed', () => callback())
  },
  env() {
    return ipcRenderer.invoke('env')
  },
  /** @param {(environment:AppEnvironment)=>void} callback @returns {() => void} */
  onEnv(callback) {
    return subscribe('env', (_event, environment) => callback(environment))
  },
})
