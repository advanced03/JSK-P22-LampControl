// Ambilight color processing and settings.
;(function (root, factory) {
  const api = factory()
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  else root.AmbiCore = api
})(typeof self !== 'undefined' ? self : this, function () {
  /**
   * @typedef {object} AmbilightSettings
   * @property {number} version
   * @property {boolean} bars
   * @property {number} fps
   * @property {number} smooth
   * @property {number} vivid
   * @property {number} bright
   * @property {number} minLevel
   * @property {boolean} dynamicBrightness
   * @property {string|number} screen
   * @property {string} display
   * @property {number} calRed
   * @property {number} calGreen
   * @property {number} calBlue
   */
  const SETTINGS_VERSION = 7
  // Pixels above this level count as picture content.
  const BAR_LEVEL = 10
  const NEUTRAL_SATURATION_THRESHOLD = 0.15
  const NEUTRAL_CHANNEL_SPREAD_THRESHOLD = 12
  const DOMINANT_COVERAGE_START = 0.02
  const DOMINANT_COVERAGE_FULL = 0.12
  let barCountWidth = 0
  let barCountHeight = 0
  let rowCountBuffer = new Uint32Array(0)
  let colCountBuffer = new Uint32Array(0)

  const toLinear = new Float32Array(256)
  for (let i = 0; i < 256; i++) {
    const v = i / 255
    toLinear[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  }

  function toSrgb(linear) {
    const v = Math.max(0, Math.min(1, linear))
    return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)
  }

  const luminance = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b

  // Find the picture area while ignoring isolated subtitles and highlights.
  /**
   * @param {Uint8ClampedArray|Uint8Array} data RGBA pixel data.
   * @param {number} width Frame width in pixels.
   * @param {number} height Frame height in pixels.
   * @returns {{left:number,right:number,top:number,bottom:number}|null}
   */
  function detectBars(data, width, height) {
    if (width !== barCountWidth || height !== barCountHeight) {
      barCountWidth = width
      barCountHeight = height
      rowCountBuffer = new Uint32Array(height)
      colCountBuffer = new Uint32Array(width)
    } else {
      rowCountBuffer.fill(0)
      colCountBuffer.fill(0)
    }
    const rowCount = rowCountBuffer
    const colCount = colCountBuffer
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4
        if (Math.max(data[i], data[i + 1], data[i + 2]) > BAR_LEVEL) {
          rowCount[y]++
          colCount[x]++
        }
      }
    }
    const rowIsPicture = (y) => rowCount[y] > Math.max(2, width * 0.04)
    const colIsPicture = (x) => colCount[x] > Math.max(2, height * 0.04)
    const rowRun = Math.max(3, Math.round(height * 0.12))
    const colRun = Math.max(3, Math.round(width * 0.12))

    function firstRun(length, isPicture, run, fromEnd) {
      for (let start = 0; start <= length - run; start++) {
        let ok = true
        for (let k = 0; k < run; k++) {
          const index = fromEnd ? length - 1 - (start + k) : start + k
          if (!isPicture(index)) {
            ok = false
            break
          }
        }
        if (ok) return start
      }
      return -1
    }

    const top = firstRun(height, rowIsPicture, rowRun, false)
    const left = firstRun(width, colIsPicture, colRun, false)
    if (top < 0 || left < 0) return null
    const bottom = height - 1 - firstRun(height, rowIsPicture, rowRun, true)
    const right = width - 1 - firstRun(width, colIsPicture, colRun, true)
    // Ignore small bright regions on otherwise black screens.
    const pictureWidth = right - left + 1
    const pictureHeight = bottom - top + 1
    if (pictureWidth < width * 0.5 || pictureHeight < height * 0.5 || pictureWidth * pictureHeight < width * height * 0.4) {
      return null
    }
    return { left, right, top, bottom }
  }

  // Return a representative frame color in RGB (0-255).
  /**
   * @param {Uint8ClampedArray|Uint8Array} data RGBA pixel data.
   * @param {number} width Frame width in pixels.
   * @param {number} height Frame height in pixels.
   * @param {{ignoreBars?:boolean}} [options]
   * @returns {[number, number, number]}
   */
  function frameColor(data, width, height, options = {}) {
    let left = 0
    let right = width - 1
    let top = 0
    let bottom = height - 1
    if (options.ignoreBars) {
      // Use the whole frame when no picture area is found.
      const bars = detectBars(data, width, height)
      if (bars) ({ left, right, top, bottom } = bars)
    }

    let linearR = 0, linearG = 0, linearB = 0
    let weightedR = 0, weightedG = 0, weightedB = 0, weightTotal = 0
    let chromaticCount = 0
    let count = 0
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        const i = (y * width + x) * 4
        const r = data[i], g = data[i + 1], b = data[i + 2]
        count++
        const lr = toLinear[r], lg = toLinear[g], lb = toLinear[b]
        linearR += lr
        linearG += lg
        linearB += lb
        const max = Math.max(r, g, b)
        const min = Math.min(r, g, b)
        const saturation = max ? (max - min) / max : 0
        if (
          saturation > NEUTRAL_SATURATION_THRESHOLD
          && max - min > NEUTRAL_CHANNEL_SPREAD_THRESHOLD
        ) {
          chromaticCount++
        }
        const weight = 0.1 + 0.9 * saturation * (max / 255)
        weightedR += lr * weight
        weightedG += lg * weight
        weightedB += lb * weight
        weightTotal += weight
      }
    }
    if (!count) return [0, 0, 0]

    const linearPlain = [linearR / count, linearG / count, linearB / count]
    let result = linearPlain
    if (weightTotal > 0) {
      const weighted = [weightedR / weightTotal, weightedG / weightTotal, weightedB / weightTotal]
      const weightedLum = luminance(...weighted)
      if (weightedLum > 1e-6) {
        let scale = luminance(...linearPlain) / weightedLum
        const peak = Math.max(...weighted) * scale
        if (peak > 1) scale /= peak
        const weightedColor = weighted.map((channel) => channel * scale)
        const coverage = chromaticCount / count
        const progress = Math.max(0, Math.min(
          1,
          (coverage - DOMINANT_COVERAGE_START)
            / (DOMINANT_COVERAGE_FULL - DOMINANT_COVERAGE_START)
        ))
        const strength = progress * progress * (3 - 2 * progress)
        result = linearPlain.map((channel, index) => (
          channel + (weightedColor[index] - channel) * strength
        ))
      }
    }
    return result.map(toSrgb)
  }

  // Raise saturation without shifting near-gray colors.
  function vividify(rgb, amount) {
    const [red, green, blue] = rgb.map((channel) => channel / 255)
    const maximum = Math.max(red, green, blue)
    const minimum = Math.min(red, green, blue)
    const delta = maximum - minimum
    let hue = 0
    if (delta) {
      if (maximum === red) hue = ((green - blue) / delta) % 6
      else if (maximum === green) hue = (blue - red) / delta + 2
      else hue = (red - green) / delta + 4
      hue /= 6
      if (hue < 0) hue += 1
    }
    const originalSaturation = maximum ? delta / maximum : 0
    const neutralThreshold = maximum
      ? NEUTRAL_CHANNEL_SPREAD_THRESHOLD / (maximum * 255)
      : 1
    const boostProgress = Math.max(0, Math.min(
      1,
      (originalSaturation - neutralThreshold) / 0.12
    ))
    // Fade the boost in for dim colors.
    const brightnessProgress = Math.max(0, Math.min(1, (maximum - 0.06) / 0.25))
    const smoothBoost = boostProgress * boostProgress * (3 - 2 * boostProgress)
      * brightnessProgress * brightnessProgress * (3 - 2 * brightnessProgress)
    const saturation = Math.min(
      1,
      originalSaturation * (1 + (amount / 50) * smoothBoost)
    )
    const value = maximum
    const hueSector = hue * 6
    const sector = Math.floor(hueSector)
    const fraction = hueSector - sector
    const low = value * (1 - saturation)
    const descending = value * (1 - fraction * saturation)
    const ascending = value * (1 - (1 - fraction) * saturation)
    const table = [
      [value, ascending, low],
      [descending, value, low],
      [low, value, ascending],
      [low, descending, value],
      [ascending, low, value],
      [value, low, descending],
    ]
    return table[sector % 6].map((channel) => channel * 255)
  }

  // Reduce noise in near-gray colors, especially in dark scenes.
  function grayGuard(rgb) {
    const peak = Math.max(...rgb)
    const chroma = peak - Math.min(...rgb)
    const dark = Math.max(0, Math.min(1, (140 - peak) / 100))
    const low = 4 + 6 * dark
    const high = 12 + 18 * dark
    const progress = Math.max(0, Math.min(1, (chroma - low) / (high - low)))
    const keep = progress * progress * (3 - 2 * progress)
    const mean = (rgb[0] + rgb[1] + rgb[2]) / 3
    return rgb.map((channel) => mean + (channel - mean) * keep)
  }

  // Return the sampled color with the median brightness.
  function medianColor(colors) {
    const sorted = [...colors].sort((a, b) => luminance(...a) - luminance(...b))
    return sorted[Math.floor(sorted.length / 2)]
  }

  // Convert the 0-100 smoothing setting to a time constant in seconds.
  function smoothingTimeConstant(amount) {
    const fraction = Math.max(0, Math.min(100, Number(amount) || 0)) / 100
    return fraction <= 0 ? 0 : 0.08 + Math.pow(fraction, 1.5) * 3
  }

  function smoothColor(current, target, elapsedSeconds, amount) {
    const timeConstant = smoothingTimeConstant(amount)
    const blend = timeConstant < 1e-3 ? 1 : 1 - Math.exp(-Math.max(0, elapsedSeconds) / timeConstant)
    return current.map((channel, index) => channel + (target[index] - channel) * blend)
  }

  const GLITCH_FILTER_FRAMES = 3

  // Smooth flicker while allowing confirmed scene changes through.
  const CUT_DISTANCE = 0.2
  const colorDistance = (a, b) => Math.max(...a.map((channel, index) => Math.abs(channel - b[index]))) / 255
  const approach = (from, to, seconds, timeConstant) => {
    const blend = timeConstant < 1e-3 ? 1 : 1 - Math.exp(-Math.max(0, seconds) / timeConstant)
    return from.map((channel, index) => channel + (to[index] - channel) * blend)
  }

  function createSmoother() {
    let current = null
    let reference = null
    let pending = null
    let pendingTime = 0
    return {
      reset() {
        current = null
        reference = null
        pending = null
        pendingTime = 0
      },
      step(target, elapsedSeconds, amount) {
        const timeConstant = smoothingTimeConstant(amount)
        if (!current || timeConstant < 1e-3) {
          current = [...target]
          reference = [...target]
          pending = null
          pendingTime = 0
          return current
        }
        const seconds = Math.max(0, elapsedSeconds)
        const fraction = Math.max(0, Math.min(1, (Number(amount) || 0) / 100))
        const changeDistance = colorDistance(target, reference)
        const confirmTime = changeDistance > 0.65
          ? 0.3 + 0.1 * fraction
          : 0.2 + 0.8 * fraction
        let jumped = false
        if (changeDistance > CUT_DISTANCE) {
          if (!pending || colorDistance(target, pending) > CUT_DISTANCE * 0.6) {
            pending = [...target]
            pendingTime = 0
          } else {
            pendingTime += seconds
          }
          if (pendingTime >= confirmTime) {
            reference = [...target]
            pending = null
            pendingTime = 0
            jumped = true
          }
        } else {
          pending = null
          pendingTime = 0
        }
        if (!jumped) reference = approach(reference, target, seconds, timeConstant * 2)
        const glide = colorDistance(current, reference) > 0.25 ? timeConstant * 0.6 : timeConstant
        current = approach(current, reference, seconds, glide)
        return current
      },
    }
  }
  // Below 15%, the lamp shifts colors. Dark scenes use calibrated neutral white instead.
  const NEUTRAL_BELOW = 16
  const DEFAULT_MIN_LEVEL_PERCENT = 15
  const MIN_OUTPUT_LEVEL = Math.floor((DEFAULT_MIN_LEVEL_PERCENT / 100) * 255)

  function createOutputStage() {
    return {
      reset() {},
      map(color, settings) {
        const cal = [settings.calRed, settings.calGreen, settings.calBlue].map((value) => (Number(value) || 0) / 100)
        if (!settings.dynamicBrightness) {
          const fixed = color.map((channel, index) => channel * cal[index])
          const peak = Math.max(...fixed)
          const targetPeak = Math.max(...cal) * 255
          if (peak > 1e-6) return fixed.map((channel) => channel * (targetPeak / peak))
          return cal.map((value) => (value / Math.max(...cal, 1e-6)) * targetPeak)
        }

        const floor = (Math.min(Number(settings.minLevel), Number(settings.bright)) / 100) * 255
        const scale = (Number(settings.bright) || 0) / 100
        const scaled = color.map((channel, index) => channel * cal[index] * scale)
        const peak = Math.max(...scaled)
        if (!(floor > 0.5) || peak >= floor) return scaled
        // Lift dark colors without changing their hue; fade to neutral white near black.
        const whitePeak = Math.max(...cal, 1e-6)
        const neutral = cal.map((value) => (value / whitePeak) * floor)
        if (peak <= 1e-6) return neutral
        const lifted = scaled.map((channel) => channel * (floor / peak))
        const mix = Math.min(1, Math.max(...color) / NEUTRAL_BELOW)
        return neutral.map((channel, index) => channel + (lifted[index] - channel) * mix)
      },
    }
  }

  /**
   * @returns {{
   *   reset: () => void,
   *   step: (data: Uint8ClampedArray|Uint8Array, width: number, height: number,
   *     settings: AmbilightSettings, elapsedSeconds: number) => {
   *       preview: number[], output: number[]
   *     }
   * }}
   */
  function createEngine() {
    const smoother = createSmoother()
    const recent = []
    const output = createOutputStage()
    return {
      reset() {
        smoother.reset()
        recent.length = 0
        output.reset()
      },
      // data is RGBA; preview and output are RGB values from 0 to 255.
      step(data, width, height, settings, elapsedSeconds) {
        const sampled = frameColor(data, width, height, { ignoreBars: settings.bars })
        recent.push(grayGuard(vividify(sampled, settings.vivid)))
        if (recent.length > GLITCH_FILTER_FRAMES) recent.shift()
        const target = medianColor(recent)
        const current = smoother.step(target, elapsedSeconds, settings.smooth)
        return { preview: current, output: output.map(current, settings) }
      },
    }
  }

  const SETTINGS_DEFAULTS = {
    version: SETTINGS_VERSION,
    bars: false,
    fps: 20,
    smooth: 50,
    vivid: 0,
    bright: 100,
    minLevel: DEFAULT_MIN_LEVEL_PERCENT,
    dynamicBrightness: false,
    screen: '',
    display: '',
    calRed: 100,
    calGreen: 100,
    calBlue: 100,
  }

  /**
   * @param {unknown} saved
   * @returns {AmbilightSettings}
   */
  function migrateSettings(saved) {
    const settings = saved && typeof saved === 'object' ? { ...saved } : {}
    if (!(Number(settings.version) >= 7) && settings.vivid === 40) {
      settings.vivid = SETTINGS_DEFAULTS.vivid
    }
    if (typeof settings.dynamicBrightness !== 'boolean') {
      settings.dynamicBrightness = typeof settings.constantBrightness === 'boolean'
        ? !settings.constantBrightness
        : SETTINGS_DEFAULTS.dynamicBrightness
    }
    delete settings.constantBrightness
    if (!(Number(settings.version) >= 2)) {
      if (settings.smooth === 35) settings.smooth = SETTINGS_DEFAULTS.smooth
    }
    // Version 3 introduced the 15% minimum.
    if (!(Number(settings.version) >= 3)) delete settings.minLevel
    for (const obsolete of [
      'mode', 'captureMode', 'expressiveSensitivity', 'expressiveStrength', 'minimumBrightness',
      'allowTurnOff', 'lowRed', 'lowGreen', 'lowBlue', 'hdr', 'hdramt', 'dominant',
    ]) {
      delete settings[obsolete]
    }
    settings.version = SETTINGS_VERSION
    return sanitizeSettings({ ...SETTINGS_DEFAULTS, ...settings })
  }

  /**
   * @param {Record<string, unknown>} settings
   * @returns {AmbilightSettings}
   */
  function sanitizeSettings(settings) {
    const ranges = {
      fps: [1, 30], smooth: [0, 100], vivid: [0, 100], bright: [0, 100],
      calRed: [0, 100], calGreen: [0, 100], calBlue: [0, 100], minLevel: [0, 100],
    }
    const result = { ...settings }
    for (const [name, [low, high]] of Object.entries(ranges)) {
      // null, empty strings and booleans would otherwise turn into 0 or 1 instead of the default.
      const raw = result[name]
      const value = typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '') ? Number(raw) : NaN
      result[name] = Number.isFinite(value)
        ? Math.max(low, Math.min(high, value))
        : SETTINGS_DEFAULTS[name]
    }
    for (const name of ['bars', 'dynamicBrightness']) {
      result[name] = typeof result[name] === 'boolean' ? result[name] : SETTINGS_DEFAULTS[name]
    }
    // Keep minimum at or below maximum.
    if (result.minLevel > result.bright) result.minLevel = result.bright
    if (typeof result.screen !== 'string' && !Number.isInteger(result.screen)) result.screen = ''
    if (typeof result.display !== 'string') result.display = ''
    return result
  }

  return {
    SETTINGS_VERSION,
    SETTINGS_DEFAULTS,
    detectBars,
    frameColor,
    vividify,
    grayGuard,
    medianColor,
    smoothColor,
    createSmoother,
    smoothingTimeConstant,
    createOutputStage,
    createEngine,
    sanitizeSettings,
    MIN_OUTPUT_LEVEL,
    migrateSettings,
    toLinear,
    toSrgb,
  }
})
