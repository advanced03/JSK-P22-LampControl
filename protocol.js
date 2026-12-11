// BLE command builders and parsers for the JSK-P22 / MELK lamp (decoded from the Magic Lantern app).
// Every command is 9 bytes: 0x7E ... 0xEF, written to characteristic 0xFFF3 without response.
;(function (root, factory) {
  const api = factory()
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  else root.LampProtocol = api
})(typeof self !== 'undefined' ? self : this, function () {
  // The lamp clock command carries a weekday byte. The convention the firmware expects is not verified:
  // false sends JavaScript's getDay() (Sunday = 0 ... Saturday = 6); true sends ISO (Monday = 1 ... Sunday = 7).
  // If scheduled timers fire on the wrong day, flip this one constant.
  const CLOCK_WEEKDAY_ISO = false

  const WEEK_ENABLED = 0x80 // bit 7 of the timer "weeks" byte; bits 0-6 are Monday to Sunday
  /** @param {unknown} value @returns {number} */
  const clampByte = (value) => Math.max(0, Math.min(255, Math.round(Number(value) || 0)))
  const isIntegerInRange = (value, min, max) => Number.isInteger(value) && value >= min && value <= max

  /**
   * @param {number} hour
   * @param {number} minute
   * @param {number} mode
   * @param {number} weeks
   * @returns {void}
   */
  function assertTimerFields(hour, minute, mode, weeks) {
    if (!isIntegerInRange(hour, 0, 23)) throw new RangeError('Timer hour must be an integer from 0 to 23.')
    if (!isIntegerInRange(minute, 0, 59)) throw new RangeError('Timer minute must be an integer from 0 to 59.')
    if (!isIntegerInRange(mode, 0, 1)) throw new RangeError('Timer mode must be 0 (on) or 1 (off).')
    if (!isIntegerInRange(weeks, 0, 255)) throw new RangeError('Timer weeks must be an integer from 0 to 255.')
  }

  /**
   * @param {number} kelvin
   * @returns {[number, number, number]}
   */
  function kelvinToRgb(kelvin) {
    const value = Number(kelvin)
    const temperature = Math.max(1000, Math.min(40000, Number.isFinite(value) ? value : 4000)) / 100
    let red, green, blue
    if (temperature <= 66) {
      red = 255
      green = 99.4708025861 * Math.log(temperature) - 161.1195681661
      blue = temperature <= 19
        ? 0
        : 138.5177312231 * Math.log(temperature - 10) - 305.0447927307
    } else {
      red = 329.698727446 * Math.pow(temperature - 60, -0.1332047592)
      green = 288.1221695283 * Math.pow(temperature - 60, -0.0755148492)
      blue = 255
    }
    return [red, green, blue].map(clampByte)
  }

  return {
    CLOCK_WEEKDAY_ISO,
    WEEK_ENABLED,
    clampByte,
    kelvinToRgb,
    /** @param {boolean} on @returns {number[]} */
    power: (on) => [0x7e, 4, 4, +!!on, 0, +!!on, 0xff, 0, 0xef],
    // The last data byte is 0x10 for a normal color. The original app sends 0x20 instead for the fast, continuously
    // changing colors of its music mode; "streaming" selects that variant (experimental, not verified on the lamp).
    /** @param {number} r @param {number} g @param {number} b @param {boolean} [streaming] @returns {number[]} */
    color: (r, g, b, streaming = false) => [0x7e, 7, 5, 3, clampByte(r), clampByte(g), clampByte(b), streaming ? 0x20 : 0x10, 0xef],
    /** @param {number} level @returns {number[]} */
    brightness: (level) => [0x7e, 4, 1, clampByte(level), 0xff, 0xff, 0xff, 0, 0xef],
    /** @param {number} id @returns {number[]} */
    mode: (id) => [0x7e, 5, 3, clampByte(id), 6, 0xff, 0xff, 0, 0xef],
    /** @param {number} id @returns {number[]} */
    scene: (id) => [0x7e, 5, 0x31, clampByte(id), 7, 0xff, 0xff, 1, 0xef],
    /** @param {number} value @returns {number[]} */
    speed: (value) => [0x7e, 4, 2, clampByte(value), 0xff, 0xff, 0xff, 0, 0xef],
    /** @param {boolean} on @returns {number[]} */
    mic: (on) => [0x7e, 4, 7, +!!on, 0xff, 0xff, 0xff, 0, 0xef],
    /** @param {number} index @returns {number[]} */
    eq(index) {
      if (!isIntegerInRange(index, 0, 7)) {
        throw new RangeError('EQ index must be an integer from 0 to 7.')
      }
      return [0x7e, 7, 3, index + 128, 4, 0xff, 0xff, 0, 0xef]
    },
    /** @param {number} value @returns {number[]} */
    sensitivity: (value) => [0x7e, 4, 6, clampByte(value), 0xff, 0xff, 0xff, 0, 0xef],
    /** @param {Date} [date] @returns {number[]} */
    clock(date = new Date()) {
      const day = CLOCK_WEEKDAY_ISO ? date.getDay() || 7 : date.getDay()
      return [0x7e, 7, 0x83, date.getHours(), date.getMinutes(), date.getSeconds(), day, 0xff, 0xef]
    },
    // mode: 0 = turn on, 1 = turn off. weeks: bit 7 enables the timer, bits 0-6 are Monday to Sunday.
    /**
     * @param {number} hour
     * @param {number} minute
     * @param {number} mode
     * @param {number} weeks
     * @returns {number[]}
     */
    timerWrite(hour, minute, mode, weeks) {
      assertTimerFields(hour, minute, mode, weeks)
      return [0x7e, 8, 0x82, hour, minute, 0, mode, weeks, 0xef]
    },
    /** @param {number} mode @returns {number[]} */
    timerQuery(mode) {
      if (!isIntegerInRange(mode, 0, 1)) throw new RangeError('Timer mode must be 0 (on) or 1 (off).')
      return [0x7e, 8, 0x82, 255, 255, 255, mode, 0, 0xef]
    },
    /**
     * @param {ArrayLike<number>|null|undefined} bytes
     * @param {number} mode
     * @returns {{hour:number,minute:number,weeks:number}|null}
     */
    parseTimerReport(bytes, mode) {
      if (!bytes || bytes.length < 9) return null
      if (bytes[0] !== 0x7e || bytes[1] !== 8 || bytes[2] !== 0x82 || bytes[8] !== 0xef || bytes[6] !== mode) return null
      if (!isIntegerInRange(bytes[3], 0, 23) || !isIntegerInRange(bytes[4], 0, 59)) return null
      return { hour: bytes[3], minute: bytes[4], weeks: bytes[7] }
    },
  }
})
