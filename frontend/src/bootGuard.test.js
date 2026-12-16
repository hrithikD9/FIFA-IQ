// @vitest-environment jsdom
// The inline boot guard in index.html: a failed asset load reloads once, then clears the
// service worker and caches, then shows the message; the message also shows if the app
// hasn't started after 8 seconds.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// Vite's ?raw suffix: the file is real, the resolver just doesn't know the suffix.
// eslint-disable-next-line import/no-unresolved
import html from '../index.html?raw'

const guard = html.match(/<script id="boot-guard">([\s\S]*?)<\/script>/)[1]
const root = html.match(/<div id="root">[\s\S]*?<\/div>\s*<\/div>/)[0]

let reload, unregister, deleteCache
const flush = () => new Promise((r) => setTimeout(r, 0))
const fallback = () => document.getElementById('boot-fallback')
const failAsset = (tag = 'script', url = '/assets/index-OLD.js') => {
    const el = document.createElement(tag)
    if (tag === 'script') el.src = url
    else el.href = url
    document.head.appendChild(el)
    el.dispatchEvent(new Event('error')) // load errors don't bubble; the guard listens in the capture phase
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    sessionStorage.clear()
    document.body.innerHTML = root
    reload = vi.fn()
    unregister = vi.fn(async () => true)
    deleteCache = vi.fn(async () => true)
    vi.stubGlobal('location', { ...window.location, reload })
    vi.stubGlobal('caches', { keys: async () => ['workbox-precache-v2-old', 'google-fonts-css'], delete: deleteCache })
    Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: { getRegistrations: async () => [{ unregister }] },
    })
    new Function(guard)()
})

afterEach(async () => {
    vi.useRealTimers()
    await flush() // let a hard reload still in progress finish before the stubs go
    vi.unstubAllGlobals()
})

describe('boot guard', () => {
    it('reloads once when an asset of an old build is missing', () => {
        failAsset()
        expect(reload).toHaveBeenCalledTimes(1)
        expect(unregister).not.toHaveBeenCalled()
    })

    it('then removes the service worker and its caches before reloading again', async () => {
        failAsset()
        failAsset('link', '/assets/index-OLD.css')
        vi.useRealTimers()
        await flush()
        expect(unregister).toHaveBeenCalled()
        expect(deleteCache.mock.calls.map(([k]) => k)).toEqual(['workbox-precache-v2-old', 'google-fonts-css'])
        expect(reload).toHaveBeenCalledTimes(2)
    })

    it('then stops reloading and shows the message with a Reload button', () => {
        failAsset()
        failAsset()
        failAsset()
        expect(reload).toHaveBeenCalledTimes(1) // the third failure doesn't reload (the hard reload is async)
        expect(fallback().hidden).toBe(false)
        expect(fallback().querySelector('button').textContent).toBe('Reload')
    })

    it('starts again from a plain reload once a minute has passed', () => {
        failAsset()
        vi.advanceTimersByTime(61_000)
        failAsset()
        expect(reload).toHaveBeenCalledTimes(2)
        expect(unregister).not.toHaveBeenCalled()
    })

    it('ignores failures that are not app assets', () => {
        failAsset('script', 'https://accounts.google.com/gsi/client')
        failAsset('img', '/assets/logo.png')
        expect(reload).not.toHaveBeenCalled()
    })

    it('shows the message if the app has not started after 8 seconds', () => {
        vi.advanceTimersByTime(7_900)
        expect(fallback().hidden).toBe(true)
        vi.advanceTimersByTime(200)
        expect(fallback().hidden).toBe(false)
    })

    it('shows nothing once the app has replaced the message', () => {
        document.getElementById('root').innerHTML = '<main>FIFA-IQ</main>' // what React's first render does
        vi.advanceTimersByTime(10_000)
        expect(fallback()).toBeNull()
    })

    it('Reload clears the service worker and caches, then reloads', async () => {
        vi.advanceTimersByTime(8_000)
        expect(fallback().querySelector('button').getAttribute('onclick')).toBe('window.__fifaHardReload()')
        window.__fifaHardReload() // what the button runs (jsdom doesn't run inline handlers)
        vi.useRealTimers()
        await flush()
        expect(unregister).toHaveBeenCalled()
        expect(deleteCache).toHaveBeenCalled()
        expect(reload).toHaveBeenCalledTimes(1)
    })

    it('still reloads when the browser has no service worker or Cache API', async () => {
        Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: undefined })
        vi.stubGlobal('caches', undefined)
        failAsset()
        failAsset()
        vi.useRealTimers()
        await flush()
        expect(reload).toHaveBeenCalledTimes(2)
    })
})
