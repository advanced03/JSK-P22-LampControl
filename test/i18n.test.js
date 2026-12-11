const test = require('node:test')
const assert = require('node:assert/strict')
const { translations, translateEffect } = require('../i18n.js')

const languages = Object.keys(translations)
const placeholders = (text) => (String(text).match(/\{\w+\}/g) || []).sort().join(',')

test('every language has every English key with the same placeholders', () => {
  for (const [key, value] of Object.entries(translations.en)) {
    if (typeof value !== 'string') continue
    for (const language of languages) {
      const text = translations[language][key]
      assert.equal(typeof text, 'string', `${language} is missing ${key}`)
      assert.equal(placeholders(text), placeholders(value), `${language} placeholders differ for ${key}`)
    }
  }
})

test('translated effect names stay unique per language', () => {
  const source = require('fs').readFileSync(require('path').join(__dirname, '..', 'control.js'), 'utf8')
  const names = [...source.matchAll(/\['([^']+)', \d+\]/g)].map((match) => match[1])
  assert.ok(names.length > 200)
  for (const language of languages) {
    const seen = new Map()
    for (const name of names) {
      const translated = translateEffect(name, language)
      assert.ok(!seen.has(translated), `${language}: "${name}" and "${seen.get(translated)}" both become "${translated}"`)
      seen.set(translated, name)
    }
  }
})

test('all eight languages are present and no language has extra or empty texts', () => {
  assert.deepEqual([...languages].sort(), ['de', 'en', 'es', 'fr', 'it', 'nl', 'pt-BR', 'zh-CN'])
  for (const language of languages) {
    for (const [key, text] of Object.entries(translations[language])) {
      assert.ok(key in translations.en, `${language} has the unknown key ${key}`)
      assert.ok(String(text).trim(), `${language} has an empty text for ${key}`)
    }
  }
})

test('Ambilight translations use the shared data-i18n namespace in every locale', () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const html = fs.readFileSync(path.join(__dirname, '..', 'control.html'), 'utf8')
  const keys = [...html.matchAll(/data-i18n=\"(ambi\.[^\"]+)\"/g)].map((match) => match[1])

  assert.ok(keys.length > 20)
  assert.doesNotMatch(html, /data-ambi-i18n/)
  for (const key of new Set(keys)) {
    for (const language of languages) {
      assert.equal(typeof translations[language][key], 'string', `${language} is missing ${key}`)
    }
  }
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', 'i18n.js'), 'utf8'), /root\.ambiI18n/)
})
