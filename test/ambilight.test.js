// Regression tests for the Ambilight sync logic. They run the real ambicore.js and ambilight.js inside a
// vm with a fake DOM, lamp and screen capture (see ambilight-harness.js), so they need no dependencies.
const test = require('node:test')
const assert = require('node:assert/strict')
const { makeHarness, sleep } = require('./ambilight-harness')

async function startSync(h) {
  await sleep(20) // let populateScreens() finish
  h.elements.start.click()
  await sleep(150)
}

test('screen enumeration is deferred until the Ambilight page opens and only runs once', async () => {
  const h = makeHarness()
  await sleep(20)
  assert.equal(h.screenRequests, 0)

  h.pageChange('pFx')
  await sleep(20)
  assert.equal(h.screenRequests, 0)

  h.pageChange('pAmbi')
  await sleep(20)
  h.pageChange('pAmbi')
  await sleep(20)
  assert.equal(h.screenRequests, 1)
})

test('Ambilight state transitions cover startup, sync, wizard, lock, and stop', async () => {
  const h = makeHarness()
  await sleep(20)
  h.elements.start.click()
  assert.equal(h.ambilight().getState(), 'STARTING')
  await sleep(150)
  assert.equal(h.ambilight().getState(), 'SYNCING')

  h.elements['open-calibration-wizard'].click()
  assert.equal(h.ambilight().getState(), 'PAUSED_WIZARD')
  h.elements['calibration-wizard'].close()
  assert.equal(h.ambilight().getState(), 'SYNCING')

  h.lock()
  assert.equal(h.ambilight().getState(), 'PAUSED_LOCKED')
  h.unlock()
  assert.equal(h.ambilight().getState(), 'SYNCING')
  h.ambilight().stop()
  assert.equal(h.ambilight().getState(), 'IDLE')
})

test('Ambilight consumes requestVideoFrameCallback frames when the browser supports it', async () => {
  const h = makeHarness({ useVideoFrameCallback: true, cfg: { fps: 30, smooth: 0 } })
  await startSync(h)
  assert.ok(h.frameCallbackCount >= 3)
  assert.ok(h.log.colors.length > 0)
  h.ambilight().stop()
})

test('display refresh failures are logged instead of silently discarded', async () => {
  const h = makeHarness({ screensError: new Error('display enumeration failed') })
  h.displayChange()
  await sleep(1550)
  assert.ok(h.log.warnings.some(([message]) => message.includes('display change')))
})

test('dynamic sync raises the hardware brightness cap and restores the main brightness when stopped', async () => {
  const h = makeHarness({ cfg: { dynamicBrightness: true, fps: 30, smooth: 0 }, scene: [0, 0, 0] })
  await startSync(h)
  assert.equal(h.lamp.hardwareBrightness, 100)
  h.ambilight().stop()
  await sleep(50)
  assert.equal(h.lamp.hardwareBrightness, h.lamp.brightness)
  assert.equal(h.log.brightness.at(-1), h.lamp.brightness)
})

test('stopping Ambilight waits for the brightness restore write', async () => {
  const h = makeHarness({
    cfg: { dynamicBrightness: true, fps: 30, smooth: 0 },
    stopDelay: 40,
  })
  await startSync(h)

  let stopped = false
  const stopping = h.ambilight().stop().then(() => { stopped = true })
  await sleep(10)
  assert.equal(stopped, false)
  await stopping
  assert.equal(stopped, true)
  assert.equal(h.lamp.hardwareBrightness, h.lamp.brightness)
})

test('fixed sync follows the main brightness while keeping scene colors vivid', async () => {
  const h = makeHarness({ cfg: { fps: 30, smooth: 0, vivid: 0 }, scene: [255, 255, 255] })
  h.lamp.brightness = 25
  await startSync(h)
  assert.equal(h.lamp.hardwareBrightness, 25)
  assert.equal(Math.max(...h.log.colors.at(-1).rgb), 255)
  h.ambilight().stop()
  await sleep(50)
  assert.equal(h.lamp.hardwareBrightness, 25)
})

test('turning on dynamic brightness reveals its limits and raises the hardware cap', async () => {
  const h = makeHarness({ cfg: { fps: 30 } })
  await startSync(h)
  const toggle = h.elements.dynamicBrightness
  assert.equal(h.elements['dynamic-controls'].hidden, true)
  toggle.checked = true
  toggle.emit('input')
  assert.equal(h.elements['dynamic-controls'].hidden, false)
  assert.equal(JSON.parse(h.storage.get('cfg')).dynamicBrightness, true)
  assert.equal(h.lamp.hardwareBrightness, 100)
  h.ambilight().stop()
  await sleep(50)
  assert.equal(h.lamp.hardwareBrightness, h.lamp.brightness)
})

test('the scene color is sent again after the calibration wizard closes', async () => {
  const h = makeHarness({ cfg: { fps: 30, smooth: 0, vivid: 0 }, scene: [120, 120, 200] })
  await startSync(h)
  h.elements['open-calibration-wizard'].click()
  await sleep(120)
  const wizardColor = h.log.colors.at(-1).rgb
  h.elements['calibration-wizard'].close()
  await sleep(300)
  assert.notDeepEqual(h.log.colors.at(-1).rgb, wizardColor)
  h.ambilight().stop()
})

test('the calibration wizard ends after the five channel colors', async () => {
  const h = makeHarness({ cfg: { fps: 30, smooth: 0, vivid: 0 } })
  await startSync(h)
  h.elements['open-calibration-wizard'].click()
  assert.equal(h.elements['wizard-progress'].textContent, 'wizard.progress')

  for (let step = 0; step < 4; step++) {
    h.elements['wizard-next'].click()
  }
  assert.equal(h.elements['wizard-next'].textContent, 'wizard.finish')
  h.elements['wizard-next'].click()
  assert.equal(h.elements['calibration-wizard'].open, false)
  h.ambilight().stop()
})

test('a temporarily missing display does not overwrite the preferred screen', async () => {
  const h = makeHarness({ cfg: { screen: 'screen:1:0' } })
  await sleep(30)
  h.screensResult = [{ id: 'screen:0:0', label: 'A' }]
  h.displayChange()
  await sleep(1700)
  assert.equal(JSON.parse(h.storage.get('cfg')).screen, 'screen:1:0')
})

test('corrupt saved settings are replaced by sane values', () => {
  const { makeHarness: make } = require('./ambilight-harness')
  const core = make().context.AmbiCore
  const settings = core.migrateSettings({ fps: 'abc', smooth: null, bright: 9999, vivid: -50, screen: {} })
  assert.equal(settings.fps, core.SETTINGS_DEFAULTS.fps)
  assert.equal(settings.smooth, core.SETTINGS_DEFAULTS.smooth)
  assert.equal(settings.bright, 100)
  assert.equal(settings.vivid, 0)
  assert.equal(settings.hdramt, undefined)
  assert.equal(settings.screen, '')
})

test('screen capture is requested at a small fixed size', async () => {
  const h = makeHarness({ cfg: { fps: 20 } })
  await startSync(h)
  const { mandatory } = h.constraintsSeen[0].video
  assert.equal(mandatory.maxWidth, 192)
  assert.equal(mandatory.maxHeight, 108)
  h.ambilight().stop()
})

test('a reconnect request is single-use and only honoured with auto-reconnect on', async () => {
  const h = makeHarness({ cfg: { fps: 30 } })
  await startSync(h)
  h.lamp.autoReconnect = false
  h.lamp.connected = false
  h.connectionCb(false, 'dropped')
  await sleep(50)
  h.lamp.connected = true
  h.connectionCb(true, 'connected') // manual reconnect, auto-reconnect off: no resume
  await sleep(60)
  h.lamp.autoReconnect = true
  h.connectionCb(true, 'connected') // a later status change must not resume the old session
  await sleep(1800)
  assert.equal(h.elements.start.textContent, 'button.startSync')
})

test('sync resumes by itself after an unexpected drop when auto-reconnect is on', async () => {
  const h = makeHarness({ cfg: { fps: 30 } })
  await startSync(h)
  h.lamp.connected = false
  h.connectionCb(false, 'dropped')
  await sleep(40)
  assert.equal(h.elements.start.textContent, 'button.startSync')
  h.lamp.connected = true
  h.connectionCb(true, 'connected')
  await sleep(1900)
  assert.equal(h.elements.start.textContent, 'button.stopSync')
  h.ambilight().stop()
})

test('the main brightness slider is shown only while dynamic brightness is off', async () => {
  const h = makeHarness({ cfg: { dynamicBrightness: false } })
  await sleep(20)
  assert.equal(h.elements['fixed-controls'].hidden, false)
  assert.equal(h.elements['dynamic-controls'].hidden, true)
  h.elements.dynamicBrightness.checked = true
  h.elements.dynamicBrightness.emit('input')
  assert.equal(h.elements['fixed-controls'].hidden, true)
  assert.equal(h.elements['dynamic-controls'].hidden, false)
})

test('changing the main brightness during fixed sync keeps the sync running', async () => {
  const h = makeHarness({ cfg: { dynamicBrightness: false, fps: 30, smooth: 0 } })
  await startSync(h)
  h.elements.mainBrightness.value = '40'
  h.elements.mainBrightness.emit('input')
  assert.equal(h.lamp.brightness, 40)
  assert.equal(h.elements.start.textContent, 'button.stopSync')
  h.ambilight().stop()
})

test('a small color-intensity change is sent immediately during sync', async () => {
  const h = makeHarness({
    cfg: { fps: 30, smooth: 0, vivid: 0 },
    scene: [120, 90, 90],
  })
  await startSync(h)
  const previousColor = h.log.colors.at(-1).rgb

  h.elements.vivid.value = '1'
  h.elements.vivid.emit('input')
  await sleep(250)

  const updatedColor = h.log.colors.at(-1).rgb
  assert.notDeepEqual(updatedColor, previousColor)
  assert.equal(JSON.parse(h.storage.get('cfg')).vivid, 1)
  h.ambilight().stop()
})

test('the main brightness slider follows the lamp connection', async () => {
  const h = makeHarness({})
  await sleep(20)
  assert.equal(h.elements.mainBrightness.disabled, false)
  h.lamp.connected = false
  h.connectionCb(false, 'dropped')
  assert.equal(h.elements.mainBrightness.disabled, true)
})

test('the main brightness is restored and saved across app sessions', async () => {
  const h = makeHarness({ savedBrightness: 35 })
  await sleep(20)
  assert.equal(h.lamp.brightness, 35)
  assert.equal(h.log.brightness.at(-1), 35)

  h.elements.bright.value = '47'
  h.elements.bright.emit('input')
  assert.equal(h.storage.get('lamp-brightness'), '47')
})
