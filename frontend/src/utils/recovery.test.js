// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hardReload, isChunkLoadError, listenForPreloadErrors, recover } from './recovery'

afterEach(() => {
    delete window.__fifaRecover
    delete window.__fifaHardReload
})

describe('recovery', () => {
    it('recognises failed chunk loads in every browser', () => {
        for (const message of [
            'Failed to fetch dynamically imported module: https://fifa-iq.vercel.app/assets/ModelCheck-OLD.js', // Chrome
            'error loading dynamically imported module: https://fifa-iq.vercel.app/assets/ModelCheck-OLD.js', // Firefox
            'Importing a module script failed.', // Safari
            'Unable to preload CSS for /assets/ModelCheck-OLD.css', // Vite
        ]) {
            expect(isChunkLoadError(new TypeError(message)), message).toBe(true)
        }
        expect(isChunkLoadError(Object.assign(new Error('Loading chunk 3 failed'), { name: 'ChunkLoadError' }))).toBe(true)
        expect(isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'map')"))).toBe(false)
        expect(isChunkLoadError(null)).toBe(false)
    })

    it('uses the boot guard in index.html', () => {
        window.__fifaRecover = vi.fn(() => true)
        window.__fifaHardReload = vi.fn()
        expect(recover()).toBe(true)
        hardReload()
        expect(window.__fifaHardReload).toHaveBeenCalled()
    })

    it('reports no recovery without the boot guard', () => {
        expect(recover()).toBe(false)
    })

    it('turns a failed dynamic import into a reload instead of an error', () => {
        listenForPreloadErrors()
        window.__fifaRecover = vi.fn(() => true)
        const first = new Event('vite:preloadError', { cancelable: true })
        window.dispatchEvent(first)
        expect(first.defaultPrevented).toBe(true)
        // Already reloaded twice: let the error reach the error boundary.
        window.__fifaRecover = vi.fn(() => false)
        const again = new Event('vite:preloadError', { cancelable: true })
        window.dispatchEvent(again)
        expect(again.defaultPrevented).toBe(false)
    })
})
