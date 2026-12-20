import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const config = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8'))
// Vercel sources here are path-to-regexp patterns that are also plain regular expressions.
const matches = (source, path) => new RegExp(`^${source}$`).test(path)
const headerFor = (path, key) =>
    config.headers.filter((h) => matches(h.source, path)).flatMap((h) => h.headers).find((h) => h.key === key)?.value
const cacheFor = (path) => headerFor(path, 'Cache-Control')

describe('vercel.json', () => {
    it('serves index.html for app routes, so refreshing any page works', () => {
        const [rewrite] = config.rewrites
        expect(rewrite.destination).toBe('/index.html')
        for (const path of ['/teams/81', '/club/81', '/results/900', '/profile', '/']) expect(matches(rewrite.source, path), path).toBe(true)
    })

    it('never answers a missing build file with index.html', () => {
        expect(matches(config.rewrites[0].source, '/assets/index-old123.js')).toBe(false)
    })

    it('makes browsers check index.html, routes and the service worker on every load', () => {
        for (const path of ['/', '/index.html', '/teams/81', '/sw.js', '/manifest.webmanifest']) expect(cacheFor(path), path).toBe('no-cache')
    })

    it('sends the security headers on pages, build files and the service worker', () => {
        for (const path of ['/', '/index.html', '/teams/81', '/sw.js', '/assets/index-CGvOrzpa.js']) {
            expect(headerFor(path, 'X-Frame-Options'), path).toBe('DENY')
            expect(headerFor(path, 'X-Content-Type-Options'), path).toBe('nosniff')
            expect(headerFor(path, 'Referrer-Policy'), path).toBe('strict-origin-when-cross-origin')
        }
    })

    it('caches hashed build files for a year', () => {
        expect(cacheFor('/assets/index-CGvOrzpa.js')).toBe('public, max-age=31536000, immutable')
    })
})
