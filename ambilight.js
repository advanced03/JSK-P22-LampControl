(() => {
const $ = id => document.getElementById(`ambi-${id}`);
const i18n = window.i18n;
const core = window.AmbiCore;
const t = (key, values) => i18n.t(`ambi.${key}`, values);
const MAIN_BRIGHTNESS_KEY = 'lamp-brightness';

function loadMainBrightness() {
  try {
    const saved = localStorage.getItem(MAIN_BRIGHTNESS_KEY);
    if (saved === null || saved.trim() === '') {
      return null;
    }
    const value = Number(saved);
    return Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : null;
  } catch (error) {
    console.warn('Could not read saved lamp brightness.', error);
    return null;
  }
}

function saveMainBrightness(value) {
  try {
    localStorage.setItem(MAIN_BRIGHTNESS_KEY, String(value));
  } catch (error) {
    console.error('Could not save lamp brightness.', error);
  }
}

let savedMainBrightness = loadMainBrightness();
const STATE = Object.freeze({
  IDLE: 'IDLE',
  STARTING: 'STARTING',
  SYNCING: 'SYNCING',
  RECOVERING: 'RECOVERING',
  PAUSED_WIZARD: 'PAUSED_WIZARD',
  PAUSED_LOCKED: 'PAUSED_LOCKED'
});

const RECOVERY_ATTEMPTS = 6;
const SYNC_FRAME_WIDTH = 192;
const SYNC_FRAME_HEIGHT = 108;
const NO_FRAME_TIMEOUT = 6000;

function loadSettings() {
  try {
    return core.migrateSettings(JSON.parse(localStorage.getItem('cfg') || '{}'));
  } catch (error) {
    console.warn('Could not read saved settings; using defaults.', error);
    return core.migrateSettings({});
  }
}

const settings = loadSettings();
for (const settingName of ['calRed', 'calGreen', 'calBlue']) {
  const value = Number(settings[settingName]);
  settings[settingName] = Number.isFinite(value)
    ? Math.max(0, Math.min(100, value))
    : core.SETTINGS_DEFAULTS[settingName];
}
let statusKey = 'status.notConnected';
let statusValues = {};
const calibrationControls = [
  ['cal-red', 'calRed'],
  ['cal-green', 'calGreen'],
  ['cal-blue', 'calBlue']
];
const calibrationTests = [
  { color: 'pink', rgb: [255, 48, 128] },
  { color: 'orange', rgb: [255, 96, 32] },
  { color: 'yellow', rgb: [220, 190, 32] },
  { color: 'cyan', rgb: [32, 190, 220] },
  { color: 'purple', rgb: [150, 48, 220] }
];
let state = STATE.IDLE;
let stateBeforeWizard = STATE.IDLE;
let stateBeforeLock = STATE.IDLE;
let wizardStep = 0;
let wizardOpener = null;
let forceResend = false;
let pendingSettingsResend = 0;
let calibrationRevision = 0;
const isWizardActive = () => state === STATE.PAUSED_WIZARD;
const isSyncActive = () => state === STATE.SYNCING
  || state === STATE.RECOVERING
  || state === STATE.PAUSED_WIZARD
  || state === STATE.PAUSED_LOCKED;
const isStarting = () => state === STATE.STARTING;
function setState(next) {
  state = next;
}

function setStatus(key, values = {}) {
  statusKey = key;
  statusValues = values;
  $('sync-status').textContent = t(key, values);
}

function saveSettings() {
  try {
    localStorage.setItem('cfg', JSON.stringify(settings));
  } catch (error) {
    console.error('Could not save settings.', error);
  }
}

function setCalibrationValue(settingName, value) {
  settings[settingName] = value;
  calibrationRevision++;
  const control = calibrationControls.find(([, name]) => name === settingName);
  if (control) {
    const [id] = control;
    for (const inputId of [id, `wizard-${id}`]) {
      const input = $(inputId);
      if (!input) {
        continue;
      }
      input.value = value;
      const output = input.parentElement.querySelector('output');
      if (output) {
        output.textContent = `${value}%`;
      }
      const minimum = Number(input.min);
      const maximum = Number(input.max);
      input.style.setProperty(
        '--p',
        `${(value - minimum) / (maximum - minimum) * 100}%`
      );
    }
  }
  saveSettings();
  refreshWizardColors();
}

// Preview the minimum while the slider moves.
let dimPreviewUntil = 0;
let dimPreviewTimer = null;
function previewDimWhite() {
  if (isWizardActive() || !window.lampControl.connected) {
    return;
  }
  const dimWhite = core.createOutputStage().map([0, 0, 0], settings);
  if (!sendColor(dimWhite.map(clampByte), true)) {
    return;
  }
  dimPreviewUntil = performance.now() + 2500;
  clearTimeout(dimPreviewTimer);
  dimPreviewTimer = setTimeout(() => {
    dimPreviewUntil = 0;
    if (isWizardActive() || !window.lampControl.connected) {
      return;
    }
    if (isSyncActive()) {
      forceResend = true;
    } else {
      window.lampControl.restoreState();
    }
  }, 2600);
}

function valueSuffix(id) {
  return ['smooth', 'vivid', 'bright', 'minLevel'].includes(id) ? '%' : '';
}

function showRange(id, value) {
  const input = $(id);
  settings[id] = value;
  input.value = value;
  const output = input.parentElement.querySelector('output');
  if (output) {
    output.textContent = `${value}${valueSuffix(id)}`;
  }
  input.style.setProperty('--p', `${(value - Number(input.min)) / (Number(input.max) - Number(input.min)) * 100}%`);
}

// The main brightness slider (Color page) and the one on this page show the same value.
function showMainBrightness(value) {
  const input = $('mainBrightness');
  const level = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
  input.value = level;
  input.parentElement.querySelector('output').textContent = `${level}%`;
  input.style.setProperty('--p', `${level}%`);
}

function updateBrightnessControls() {
  // Fixed brightness uses the main brightness; dynamic brightness uses the limits.
  $('dynamic-controls').hidden = !settings.dynamicBrightness;
  $('fixed-controls').hidden = settings.dynamicBrightness;
}

function bindSettings() {
  updateBrightnessControls();
  showMainBrightness(window.lampControl.brightness);
  $('mainBrightness').addEventListener('input', () => {
    const level = Number($('mainBrightness').value);
    showMainBrightness(level);
    window.lampControl.setBrightness(level);
  });
  const mainSlider = document.getElementById('bright');
  if (mainSlider) {
    mainSlider.addEventListener('input', () => {
      showMainBrightness(mainSlider.value);
      savedMainBrightness = Math.max(0, Math.min(100, Math.round(Number(mainSlider.value) || 0)));
      saveMainBrightness(savedMainBrightness);
    });
  }
  const settingIds = [
    'bars', 'dynamicBrightness',
    'fps', 'smooth', 'vivid', 'bright', 'minLevel'
  ];
  const suffix = valueSuffix;

  for (const id of settingIds) {
    const input = $(id);
    const isCheckbox = input.type === 'checkbox';
    const output = input.parentElement.querySelector('output');

    if (isCheckbox) {
      input.checked = settings[id];
    } else {
      input.value = settings[id];
    }

    if (output) {
      output.textContent = `${settings[id]}${suffix(id)}`;
    }

    const updateSetting = () => {
      settings[id] = isCheckbox ? input.checked : input.type === 'range'
        ? Number(input.value)
        : input.value;
      if (id === 'dynamicBrightness') {
        updateBrightnessControls();
        if (isSyncActive()) {
          window.lampControl.setAmbilightRunning(true, settings.dynamicBrightness);
        }
      }
      if (isSyncActive() && id !== 'fps') {
        pendingSettingsResend = 3;
      }
      if (output) {
        output.textContent = `${settings[id]}${suffix(id)}`;
      }
      // Keep minimum at or below maximum.
      if (id === 'minLevel' && settings.minLevel > settings.bright) {
        showRange('bright', settings.minLevel);
      } else if (id === 'bright' && settings.bright < settings.minLevel) {
        showRange('minLevel', settings.bright);
      }
      if (id === 'minLevel') {
        previewDimWhite();
      }
      saveSettings();
      if (id === 'fps') {
        applyCaptureFrameRate();
      }
    };

    input.addEventListener('input', updateSetting);
    input.addEventListener('change', updateSetting);
  }

  for (const [id, settingName] of calibrationControls) {
    const input = $(id);
    const output = input.parentElement.querySelector('output');
    input.value = settings[settingName];
    output.textContent = `${settings[settingName]}%`;

    const updateCalibration = () => setCalibrationValue(settingName, Number(input.value));
    input.addEventListener('input', updateCalibration);
    input.addEventListener('change', updateCalibration);
  }

  $('reset-calibration').addEventListener('click', () => {
    for (const [, settingName] of calibrationControls) {
      setCalibrationValue(settingName, 100);
    }
  });

  $('reset-response').addEventListener('click', () => {
    for (const id of ['fps', 'smooth', 'vivid', 'bright', 'minLevel', 'dynamicBrightness']) {
      const input = $(id);
      const value = core.SETTINGS_DEFAULTS[id];
      settings[id] = value;
      if (input.type === 'checkbox') {
        input.checked = value;
      } else {
        input.value = value;
        const output = input.parentElement.querySelector('output');
        if (output) output.textContent = `${value}${valueSuffix(id)}`;
      }
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
}

function calibrateColor([red, green, blue]) {
  return [
    red * settings.calRed / 100,
    green * settings.calGreen / 100,
    blue * settings.calBlue / 100
  ];
}

function clampByte(value) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function formatHexColor(rgb) {
  return `#${rgb.map(channel => clampByte(channel).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

function refreshWizardColors() {
  if (!isWizardActive()) {
    return;
  }

  const test = calibrationTests[wizardStep];
  const referenceColor = test.rgb.map(channel => clampByte(channel * settings.bright / 100));
  const outputColor = calibrateColor(test.rgb).map(channel => (
    clampByte(channel * settings.bright / 100)
  ));

  $('wizard-reference').style.background = `rgb(${referenceColor.join(', ')})`;
  $('wizard-sent').style.background = `rgb(${outputColor.join(', ')})`;
  const referenceHex = formatHexColor(referenceColor);
  const outputHex = formatHexColor(outputColor);
  $('wizard-reference-value').textContent = referenceHex;
  $('wizard-sent-value').textContent = outputHex;
  $('wizard-reference').setAttribute(
    'aria-label',
    `${t('wizard.reference')}: ${referenceHex}`
  );
  $('wizard-sent').setAttribute(
    'aria-label',
    `${t('wizard.sent')}: ${outputHex}`
  );
  sendColor(outputColor, true);
}

function renderWizardStep() {
  const test = calibrationTests[wizardStep];
  $('wizard-progress').textContent = t('wizard.progress', {
    current: wizardStep + 1,
    total: calibrationTests.length
  });
  $('wizard-step-title').textContent = t(`wizard.color.${test.color}`);
  $('wizard-step-description').textContent = t(
    `wizard.color.${test.color}Description`
  );
  $('wizard-hint').textContent = t('wizard.adjustHint');
  $('wizard-previous').disabled = wizardStep === 0;
  $('wizard-next').textContent = t(
    wizardStep === calibrationTests.length - 1 ? 'wizard.finish' : 'wizard.next'
  );
  refreshWizardColors();
}

function openCalibrationWizard() {
  if (!window.lampControl.connected) {
    setStatus('wizard.noConnection');
    return;
  }

  stateBeforeWizard = state;
  wizardOpener = document.activeElement;
  setState(STATE.PAUSED_WIZARD);
  wizardStep = 0;
  $('wizard-status').textContent = '';
  for (const [id, settingName] of calibrationControls) {
    const input = $(`wizard-${id}`);
    input.value = settings[settingName];
    input.parentElement.querySelector('output').textContent = `${settings[settingName]}%`;
    input.style.setProperty(
      '--p',
      `${(settings[settingName] - Number(input.min)) / (Number(input.max) - Number(input.min)) * 100}%`
    );
    input.oninput = () => setCalibrationValue(settingName, Number(input.value));
    input.onchange = () => setCalibrationValue(settingName, Number(input.value));
  }
  $('calibration-wizard').showModal();
  renderWizardStep();
}

function closeCalibrationWizard() {
  if (state === STATE.PAUSED_WIZARD) {
    setState(stateBeforeWizard);
  } else if (state === STATE.PAUSED_LOCKED && stateBeforeLock === STATE.PAUSED_WIZARD) {
    stateBeforeLock = stateBeforeWizard;
  } else {
    if (wizardOpener && typeof wizardOpener.focus === 'function') {
      wizardOpener.focus();
    }
    wizardOpener = null;
    return;
  }

  if (wizardOpener && typeof wizardOpener.focus === 'function') {
    wizardOpener.focus();
  }
  wizardOpener = null;
  if (isSyncActive()) {
    // The next frame restores the scene color.
    forceResend = true;
  } else if (window.lampControl.connected) {
    window.lampControl.restoreState();
  }
}

let loopId = 0;
let resumeAfterReconnect = false;
let startGeneration = 0;
let stream = null;

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

// Match capture rate to the sync rate.
function captureFrameRate() {
  return Math.max(5, Math.min(30, Math.ceil(Number(settings.fps) || 20)));
}

function applyCaptureFrameRate() {
  if (!stream) {
    return;
  }
  for (const track of stream.getVideoTracks()) {
    track.applyConstraints({ frameRate: { max: captureFrameRate() } }).catch(error => {
      console.warn('Could not update the screen capture frame rate.', error);
    });
  }
}

function sendColor(rgb, testColor = false) {
  if (!window.lampControl.sendColor(rgb[0], rgb[1], rgb[2], null, testColor)) {
    setStatus('status.notConnected');
    return false;
  }
  if (isWizardActive()) {
    $('wizard-status').textContent = '';
  }
  return true;
}

const video = $('video');
const canvas = $('cv');
const context = canvas.getContext('2d', { willReadFrequently: true });

function waitForVideoFrame(fallbackDelay) {
  if (typeof video.requestVideoFrameCallback !== 'function') {
    return sleep(fallbackDelay).then(() => true);
  }
  return new Promise(resolve => {
    let callbackId = 0;
    const timeoutId = setTimeout(() => finish(false), Math.max(1000, fallbackDelay * 2));
    const finish = receivedFrame => {
      clearTimeout(timeoutId);
      if (!receivedFrame && callbackId && typeof video.cancelVideoFrameCallback === 'function') {
        video.cancelVideoFrameCallback(callbackId);
      }
      resolve(receivedFrame);
    };
    callbackId = video.requestVideoFrameCallback(() => finish(true));
  });
}

async function startCapture(generation) {
  const sourceId = await window.api.captureSource();
  if (generation !== startGeneration) {
    return false;
  }

  const nextStream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      mandatory: {
        chromeMediaSource: 'desktop',
        chromeMediaSourceId: sourceId,
        // AmbiCore processes 192x108 pixels, so capture no more than the analysis needs.
        maxWidth: SYNC_FRAME_WIDTH,
        maxHeight: SYNC_FRAME_HEIGHT,
        maxFrameRate: captureFrameRate()
      }
    }
  });
  if (generation !== startGeneration) {
    nextStream.getTracks().forEach(track => track.stop());
    return false;
  }

  stopCapture();
  stream = nextStream;
  // Recover if the display or its mode changes.
  nextStream.getVideoTracks().forEach(track => {
    track.addEventListener('ended', () => {
      if (stream === nextStream) {
        recoverCapture();
      }
    });
  });
  video.srcObject = stream;
  await video.play();
  if (generation !== startGeneration) {
    if (stream === nextStream) {
      stopCapture();
    }
    return false;
  }
  return true;
}

function stopCapture() {
  if (stream) {
    stream.getTracks().forEach(track => track.stop());
  }
  stream = null;
  video.srcObject = null;
}

function completeRecovery() {
  if (state === STATE.RECOVERING) {
    setState(STATE.SYNCING);
  } else if (state === STATE.PAUSED_WIZARD && stateBeforeWizard === STATE.RECOVERING) {
    stateBeforeWizard = STATE.SYNCING;
  } else if (state === STATE.PAUSED_LOCKED && stateBeforeLock === STATE.RECOVERING) {
    stateBeforeLock = STATE.SYNCING;
  }
}

// Restart capture after display changes, sleep, or stream failure.
async function recoverCapture() {
  if (!isSyncActive() || state === STATE.PAUSED_LOCKED || state === STATE.PAUSED_WIZARD || state === STATE.RECOVERING) {
    return;
  }

  setState(STATE.RECOVERING);
  const generation = ++startGeneration;
  setStatus('status.recovering');
  stopCapture();
  let lastError = null;
  try {
    for (let attempt = 0; attempt < RECOVERY_ATTEMPTS; attempt++) {
      await sleep(Math.min(1000 * 2 ** attempt, 8000));
      // Wait until Windows unlocks before retrying.
      while (state === STATE.PAUSED_LOCKED && generation === startGeneration) {
        await sleep(1000);
      }
      if (!isSyncActive() || generation !== startGeneration) {
        return;
      }
      try {
        await refreshScreens();
        if (generation !== startGeneration) {
          return;
        }
        if (await startCapture(generation)) {
          completeRecovery();
          setStatus('status.syncing');
          return;
        }
      } catch (error) {
        lastError = error;
      }
    }
    stopSync();
    setStatus('status.captureFailed', { message: lastError ? lastError.message : '' });
  } finally {
    if (state === STATE.RECOVERING) {
      setState(STATE.SYNCING);
    }
  }
}

let streamHealthTimer = null;

function startStreamHealthCheck() {
  if (streamHealthTimer) {
    return;
  }
  streamHealthTimer = setInterval(() => {
    if (!isSyncActive() || state === STATE.RECOVERING || isStarting()
      || state === STATE.PAUSED_LOCKED || state === STATE.PAUSED_WIZARD) {
      return;
    }
    const tracks = stream ? stream.getVideoTracks() : [];
    if (!stream || tracks.length === 0 || tracks.every(track => track.readyState === 'ended')) {
      recoverCapture();
    }
  }, 2000);
}

function stopStreamHealthCheck() {
  clearInterval(streamHealthTimer);
  streamHealthTimer = null;
}

function stopSync() {
  stopStreamHealthCheck();
  if (!isSyncActive() && !isStarting()) {
    return Promise.resolve();
  }

  startGeneration++;
  loopId++;
  setState(STATE.IDLE);
  pendingSettingsResend = 0;
  stopCapture();
  $('start').textContent = t('button.startSync');
  $('start').disabled = !window.lampControl.connected;
  return window.lampControl.setAmbilightRunning(false);
}

window.ambilight = {
  stop() {
    resumeAfterReconnect = false;
    if (!isSyncActive() && !isStarting()) {
      return Promise.resolve();
    }
    const stopping = stopSync();
    setStatus('status.stopped');
    return stopping;
  },
  getState() {
    return state;
  }
};

function beginSync() {
  setState(STATE.SYNCING);
  startStreamHealthCheck();
  $('start').textContent = t('button.stopSync');
  window.lampControl.setAmbilightRunning(true, settings.dynamicBrightness);
  setStatus('status.syncing');
  syncLoop(++loopId);
}

async function syncLoop(id) {
  const engine = core.createEngine();
  let lastSentColor = null;
  let lastSendTime = 0;
  let lastCalibrationRevision = calibrationRevision;
  let previousFrameTime = performance.now();
  let lastFrameTime = performance.now();

  while (isSyncActive() && id === loopId) {
    const frameStart = performance.now();
    if (state === STATE.PAUSED_WIZARD || state === STATE.PAUSED_LOCKED
      || performance.now() < dimPreviewUntil) {
      // Resume immediately after the wizard closes.
      previousFrameTime = frameStart;
      lastFrameTime = frameStart;
      lastSentColor = null;
      engine.reset();
      await sleep(100);
      continue;
    }

    const frameReceived = await waitForVideoFrame(1000 / settings.fps);
    if (!isSyncActive() || id !== loopId) break;
    const frameTime = performance.now();
    if (frameReceived && frameTime - previousFrameTime >= 1000 / settings.fps
      && video.readyState >= 2 && video.videoWidth > 0) {
      const frameStart = frameTime;
      lastFrameTime = frameStart;
      context.drawImage(video, 0, 0, SYNC_FRAME_WIDTH, SYNC_FRAME_HEIGHT);
      const image = context.getImageData(0, 0, SYNC_FRAME_WIDTH, SYNC_FRAME_HEIGHT);
      const elapsed = Math.min((frameStart - previousFrameTime) / 1000, 1);
      previousFrameTime = frameStart;
      const result = engine.step(image.data, SYNC_FRAME_WIDTH, SYNC_FRAME_HEIGHT, settings, elapsed);
      if (pendingSettingsResend > 0 && --pendingSettingsResend === 0) {
        forceResend = true;
      }

      const previewColor = result.preview.map(clampByte);
      const outputColor = result.output.map(clampByte);
      $('sw').style.background = `rgb(${previewColor[0]}, ${previewColor[1]}, ${previewColor[2]})`;

      const changedEnough = !lastSentColor || outputColor.reduce(
        (difference, channel, index) => difference + Math.abs(channel - lastSentColor[index]),
        0
      ) >= 3;
      const needsRefresh = lastSentColor
        && outputColor.some((channel, index) => channel !== lastSentColor[index])
        && frameStart - lastSendTime > 1500;
      const calibrationChanged = calibrationRevision !== lastCalibrationRevision;

      if (window.lampControl.connected && (changedEnough || needsRefresh || calibrationChanged || forceResend)) {
        if (sendColor(outputColor)) {
          lastSentColor = outputColor;
          lastSendTime = frameStart;
          lastCalibrationRevision = calibrationRevision;
          forceResend = false;
        }
      }
    } else if (frameTime - lastFrameTime > NO_FRAME_TIMEOUT && state !== STATE.RECOVERING && !isStarting()) {
      // Restart a stream that stops delivering frames.
      lastFrameTime = frameTime;
      recoverCapture();
    }
  }
}

async function toggleSync() {
  if (isWizardActive() || state === STATE.PAUSED_LOCKED) {
    return;
  }

  if (!window.lampControl.connected) {
    setStatus('status.notConnected');
    return;
  }

  if (window.lampControl.poweredOff) {
    setStatus('status.lampOff');
    return;
  }

  if (isSyncActive()) {
    resumeAfterReconnect = false;
    stopSync();
    setStatus('status.stopped');
    return;
  }

  if (isStarting()) {
    return;
  }

  const generation = ++startGeneration;
  setState(STATE.STARTING);
  $('start').disabled = true;
  try {
    await populateScreens();
    if (generation !== startGeneration) {
      return;
    }
    if (!await startCapture(generation) || generation !== startGeneration) {
      return;
    }
  } catch (error) {
    if (generation !== startGeneration) {
      return;
    }
    setState(STATE.IDLE);
    stopCapture();
    $('start').disabled = !window.lampControl.connected;
    setStatus('status.captureFailed', { message: error.message });
    return;
  }

  setState(STATE.IDLE);
  $('start').disabled = !window.lampControl.connected;
  beginSync();
}

let wasConnected = false;

// Update sync state only when the connection actually changes.
function updateConnection(connected, status) {
  const justConnected = connected && !wasConnected;
  wasConnected = connected;
  $('connection-status').textContent = status;
  $('start').disabled = !connected;
  $('mainBrightness').disabled = !connected;
  if (connected) {
    if (justConnected && savedMainBrightness !== null) {
      window.lampControl.setBrightness(savedMainBrightness);
    }
    showMainBrightness(window.lampControl.brightness);
  }
  if (!connected) {
    if (isSyncActive() || isStarting()) {
      // Resume after an unexpected disconnect.
      resumeAfterReconnect = !window.lampControl.disconnectedManually;
      stopSync();
    }
    if (isWizardActive()) {
      $('wizard-status').textContent = t('wizard.disconnected');
    }
    setStatus('status.notConnected');
  } else {
    if (justConnected && !isSyncActive() && !isStarting()) {
      setStatus('status.stopped');
      refreshWizardColors();
    }
    if (resumeAfterReconnect) {
      // The request belongs to the session that dropped: use it once, and only with auto-reconnect on.
      resumeAfterReconnect = false;
      if (window.lampControl.autoReconnect) {
        setTimeout(() => {
          if (!isSyncActive() && !isStarting() && window.lampControl.connected) {
            toggleSync();
          }
        }, 1500);
      }
    }
  }
}

async function refreshScreens() {
  const screens = await window.api.screens();
  const select = $('screen');
  select.replaceChildren();
  screens.forEach(({ label, id, displayId }) => {
    const option = new Option(label, id);
    option.dataset.display = displayId || '';
    select.add(option);
  });
  const displayOf = (id) => (screens.find((screen) => screen.id === id) || {}).displayId || '';

  if (screens.length === 0) {
    select.disabled = true;
    return;
  }

  select.disabled = false;
  // Match the saved display before its position, which can change.
  const savedIndex = Number.isInteger(settings.screen)
    ? Math.max(0, Math.min(settings.screen, screens.length - 1))
    : -1;
  const match = (settings.display && screens.find(({ displayId }) => displayId === settings.display))
    || screens.find(({ id }) => id === settings.screen)
    || screens[savedIndex >= 0 ? savedIndex : 0];
  select.value = match.id;
  if (!settings.screen || Number.isInteger(settings.screen)) {
    settings.screen = match.id;
    settings.display = displayOf(match.id);
    saveSettings();
  } else if (!settings.display && screens.some(({ id }) => id === settings.screen)) {
    settings.display = displayOf(settings.screen);
    saveSettings();
  }
  window.api.setScreen(match.id, displayOf(match.id));
}

function refreshScreensSafely(reason) {
  return refreshScreens().catch(error => {
    console.warn(`Could not refresh displays after ${reason}.`, error);
  });
}

let screensLoaded = false;
let screensRequest = null;

function populateScreens() {
  if (screensLoaded) {
    return Promise.resolve(true);
  }
  if (!screensRequest) {
    screensRequest = refreshScreens()
      .then(() => {
        screensLoaded = true;
        return true;
      })
      .catch(error => {
        setStatus('status.screensFailed', { message: error.message });
        return false;
      })
      .finally(() => {
        screensRequest = null;
      });
  }
  return screensRequest;
}

bindSettings();

$('start').addEventListener('click', toggleSync);
$('open-calibration-wizard').addEventListener('click', openCalibrationWizard);
$('wizard-cancel').addEventListener('click', () => $('calibration-wizard').close());
$('wizard-previous').addEventListener('click', () => {
  if (wizardStep > 0) {
    wizardStep--;
    renderWizardStep();
  }
});
$('wizard-next').addEventListener('click', () => {
  if (wizardStep === calibrationTests.length - 1) {
    $('calibration-wizard').close();
    return;
  }
  wizardStep++;
  renderWizardStep();
});
$('calibration-wizard').addEventListener('close', closeCalibrationWizard);

window.lampControl.onConnectionChange(updateConnection);
document.addEventListener('languagechange', () => {
  setStatus(statusKey, statusValues);
  if (isWizardActive()) {
    renderWizardStep();
  }
  $('start').textContent = t(isSyncActive() ? 'button.stopSync' : 'button.startSync');
});

$('screen').addEventListener('change', async () => {
  settings.screen = $('screen').value;
  settings.display = ($('screen').selectedOptions[0] || {}).dataset?.display || '';
  saveSettings();
  window.api.setScreen(settings.screen, settings.display);

  if (isSyncActive()) {
    const generation = ++startGeneration;
    stopCapture();
    try {
      await startCapture(generation);
    } catch (error) {
      if (generation !== startGeneration) {
        return;
      }
      stopSync();
      setStatus('status.captureFailed', { message: error.message });
    }
  }
});

// Recover capture after display changes or sleep.
let displayChangeTimer = null;
window.api.onDisplayChange(() => {
  clearTimeout(displayChangeTimer);
  displayChangeTimer = setTimeout(() => {
    refreshScreensSafely('a display change');
    recoverCapture();
  }, 1500);
});
window.api.onResume(() => {
  refreshScreensSafely('system resume');
  setTimeout(recoverCapture, 2000);
});
// Pause capture recovery while Windows is locked.
window.api.onLock(() => {
  if (isSyncActive() && state !== STATE.PAUSED_LOCKED) {
    stateBeforeLock = state;
    setState(STATE.PAUSED_LOCKED);
  }
});
window.api.onUnlock(() => {
  if (state === STATE.PAUSED_LOCKED) {
    setState(stateBeforeLock);
  }
  refreshScreensSafely('unlock');
  if (state === STATE.RECOVERING || state === STATE.SYNCING) {
    setTimeout(recoverCapture, 1500);
  }
});

document.addEventListener('pagechange', (event) => {
  if (event.detail.page === 'pAmbi') {
    void populateScreens();
  }
});
})();
