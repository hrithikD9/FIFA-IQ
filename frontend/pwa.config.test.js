import { describe, expect, it } from 'vitest'
import { pwaOptions } from './pwa.config.js'

const { manifest, workbox, devOptions } = pwaOptions({})
const cachedBy = (href) =>
    workbox.runtimeCaching.filter(({ urlPattern }) => urlPattern({ url: new URL(href), request: { headers: new Headers() } }))

describe('the installable app', () => {
    it('has the manifest an install needs', () => {
        expect(manifest).toMatchObject({ name: 'FIFA-IQ', start_url: '/', display: 'standalone', theme_color: '#0B0D14', background_color: '#0B0D14' })
        expect(manifest.icons.map((i) => `${i.sizes} ${i.purpose ?? 'any'}`)).toEqual(
            expect.arrayContaining(['192x192 any', '512x512 any', '512x512 maskable']),
        )
    })

    it('precaches only the app shell', () => {
        expect(workbox.globPatterns).toEqual(['**/*.{js,css,html,svg,png,ico}'])
        expect(workbox.globIgnores).toEqual(['**/EmojiBox-*.js', 'goal-push.png', 'red-push.png', 'share.png']) // big, and only for who opens it, or not for the app at all
    })

    it('has the part for notifications, which is in the precache too, so that a change of it is a new version', () => {
        expect(workbox.importScripts).toEqual(['/push-sw.js'])
    })

    it('never caches auth, the API, AI answers or other sites; only Google Fonts', () => {
        for (const href of [
            'https://abcd.supabase.co/auth/v1/token?grant_type=refresh_token',
            'https://abcd.supabase.co/rest/v1/profiles',
            'https://abcd.supabase.co/storage/v1/object/public/avatars/a.png',
            'https://api.fifa-iq.example/api/v1/notifications',
            'https://api.fifa-iq.example/api/v1/matches/1/ask',
            'https://api.fifa-iq.example/api/v1/fixtures',
            'http://localhost:8000/api/v1/predictions',
            'https://accounts.google.com/o/oauth2/v2/auth',
            'https://flagcdn.com/w40/br.png',
        ]) {
            expect(cachedBy(href), href).toEqual([])
        }
        // A profile photo as the page loads it: the newest version always comes from Supabase.
        const photo = { url: new URL('https://abcd.supabase.co/storage/v1/object/public/avatars/u1/avatar.webp?v=2'), request: { mode: 'no-cors', destination: 'image' }, sameOrigin: false }
        expect(workbox.runtimeCaching.filter(({ urlPattern }) => urlPattern(photo))).toEqual([])
        expect(cachedBy('https://fonts.googleapis.com/css2?family=Inter')).toHaveLength(1)
        expect(cachedBy('https://fonts.gstatic.com/s/inter/v1/a.woff2')).toHaveLength(1)
    })

    it('loads pages from the network, with the cached shell only as the offline fallback', () => {
        const page = (path, extra = {}) =>
            workbox.runtimeCaching.filter(({ urlPattern }) =>
                urlPattern({ url: new URL(path, 'https://fifa-iq.vercel.app'), request: { mode: 'navigate' }, sameOrigin: true, ...extra }),
            )
        for (const path of ['/', '/teams/81', '/league?tab=1']) {
            const [route] = page(path)
            expect(route, path).toMatchObject({ handler: 'NetworkOnly', options: { precacheFallback: { fallbackURL: 'index.html' } } })
        }
        expect(page('/api/v1/me')).toEqual([]) // never answered with the page
        expect(page('/', { sameOrigin: false })).toEqual([])
        expect(page('/', { request: { mode: 'cors' } })).toEqual([])
        expect(workbox.navigateFallback).toBeNull()
        expect(workbox.directoryIndex).toBe('') // `/` is not matched to the precached index.html
    })

    it('lets a new version take over at once and drops the old caches', () => {
        expect(workbox).toMatchObject({ skipWaiting: true, clientsClaim: true, cleanupOutdatedCaches: true })
    })

    it('registers no service worker in `npm run dev` unless asked to', () => {
        expect(devOptions.enabled).toBe(false)
        expect(pwaOptions({ VITE_PWA_DEV: 'true' }).devOptions.enabled).toBe(true)
    })
})
