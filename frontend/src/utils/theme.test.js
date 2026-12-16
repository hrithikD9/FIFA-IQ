// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BAR_COLOURS, THEME_KEY, applyTheme, readPreference, resolveTheme, savePreference } from './theme'
// Vite's ?raw suffix: the file is real, the resolver just doesn't know the suffix.
// eslint-disable-next-line import/no-unresolved
import html from '../../index.html?raw'

const media = (light) => (query) => ({ matches: query === '(prefers-color-scheme: light)' && light, media: query })
const memory = (initial = {}) => {
    const data = { ...initial }
    return { getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = String(v)), data }
}
const blocked = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } } // prettier-ignore

// Node's own (unconfigured) localStorage hides jsdom's: tests use an in-memory one, as elsewhere.
beforeEach(() => Object.defineProperty(window, 'localStorage', { value: memory(), configurable: true }))
afterEach(() => {
    document.documentElement.className = ''
    document.documentElement.style.colorScheme = ''
})

describe('theme preference', () => {
    it('reads a saved choice, and "system" for anything else', () => {
        expect(readPreference(memory({ [THEME_KEY]: 'light' }))).toBe('light')
        expect(readPreference(memory({ [THEME_KEY]: 'dark' }))).toBe('dark')
        expect(readPreference(memory({ [THEME_KEY]: 'system' }))).toBe('system')
        expect(readPreference(memory())).toBe('system') // default
        expect(readPreference(memory({ [THEME_KEY]: 'purple' }))).toBe('system')
        expect(readPreference(blocked)).toBe('system')
    })

    it('saves the choice, and survives storage that refuses', () => {
        const storage = memory()
        savePreference('light', storage)
        expect(storage.data[THEME_KEY]).toBe('light')
        expect(() => savePreference('dark', blocked)).not.toThrow()
    })

    it('resolves "system" from the device, falling back to dark', () => {
        expect(resolveTheme('light', media(false))).toBe('light')
        expect(resolveTheme('dark', media(true))).toBe('dark')
        expect(resolveTheme('system', media(true))).toBe('light')
        expect(resolveTheme('system', media(false))).toBe('dark')
        expect(resolveTheme('system', undefined)).toBe('dark') // no matchMedia
        expect(resolveTheme('system', () => { throw new Error('no') })).toBe('dark') // prettier-ignore
    })

    it('puts exactly one theme class on <html>', () => {
        applyTheme('light')
        expect(document.documentElement.classList.contains('light')).toBe(true)
        applyTheme('dark')
        expect([...document.documentElement.classList]).toEqual(['dark'])
        expect(document.documentElement.style.colorScheme).toBe('dark')
    })

    it('sets the phone status bar to the page background', () => {
        const bar = document.createElement('meta')
        bar.name = 'theme-color'
        document.head.append(bar)
        applyTheme('light')
        expect(bar.content).toBe(BAR_COLOURS.light)
        applyTheme('dark')
        expect(bar.content).toBe(BAR_COLOURS.dark)
        bar.remove()
    })
})

describe('the no-flash script in index.html', () => {
    const script = html.match(/<script>([\s\S]*?)<\/script>/)[1]
    const head = html.slice(0, html.indexOf('</head>'))

    // Runs the inline script as the browser would, with a given saved choice and device setting.
    const run = ({ saved, light = false, storage } = {}) => {
        document.documentElement.className = ''
        const store = storage ?? memory(saved ? { [THEME_KEY]: saved } : {})
        new Function('localStorage', 'window', 'document', script)(store, { matchMedia: media(light) }, document)
        return [...document.documentElement.classList]
    }

    it('runs in <head>, before the stylesheet and the app', () => {
        expect(head).toContain(script)
        expect(head.indexOf(script)).toBeLessThan(head.indexOf('/src/index.css'))
        expect(html.indexOf(script)).toBeLessThan(html.indexOf('/src/main.jsx'))
        expect(script).toContain(`'${THEME_KEY}'`) // the same key as utils/theme.js
    })

    it('applies the saved choice, else the device setting, else dark', () => {
        expect(run({ saved: 'light' })).toEqual(['light'])
        expect(run({ saved: 'dark', light: true })).toEqual(['dark'])
        expect(run({ saved: 'system', light: true })).toEqual(['light'])
        expect(run({ light: true })).toEqual(['light'])
        expect(run({ light: false })).toEqual(['dark'])
        expect(run({ saved: 'purple' })).toEqual(['dark'])
        expect(run({ storage: blocked })).toEqual(['dark'])
        expect(document.documentElement.style.colorScheme).toBe('dark')
    })

    it('sets the status bar colour the same way as utils/theme.js', () => {
        expect(script).toContain(`'${BAR_COLOURS.light}'`)
        expect(script).toContain(`'${BAR_COLOURS.dark}'`)
        expect(head.indexOf('name="theme-color"')).toBeLessThan(head.indexOf(script)) // the meta exists when it runs
    })

    it('agrees with utils/theme.js for every case', () => {
        for (const saved of [undefined, 'light', 'dark', 'system', 'purple']) {
            for (const light of [true, false]) {
                const expected = resolveTheme(readPreference(memory(saved ? { [THEME_KEY]: saved } : {})), media(light))
                expect(run({ saved, light })).toEqual([expected])
            }
        }
    })
})
