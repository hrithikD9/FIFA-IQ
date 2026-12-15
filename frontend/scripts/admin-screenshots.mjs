// Screenshots of the admin dashboard at five widths, with fake API data.
//
//   cd frontend && npx playwright install chromium   # once
//   npm run screenshots:admin
//
// Starts the Vite dev server with fake Supabase and API addresses, signs in a fake
// admin (a session in localStorage; /auth/v1 is answered here), answers every API
// call from scripts/admin-screenshot-data.mjs and blocks all other network traffic
// except fonts and flags. Nothing reaches a real backend or Supabase project.
// Writes docs/screenshots/admin/admin-<width>.png and fails if a width scrolls
// sideways. CI does not run this.

import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { ADMIN_USER, NOW, ROUTES } from './admin-screenshot-data.mjs'

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.resolve(FRONTEND, '../docs/screenshots/admin')
const WIDTHS = [1440, 1280, 1024, 768, 390]
const SUPABASE = 'http://supabase.fake.test'
const API = 'http://api.fake.test/api/v1'
const ALLOWED_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'flagcdn.com', 'upload.wikimedia.org']

// Set before Vite starts: these win over any frontend/.env file.
process.env.VITE_SUPABASE_URL = SUPABASE
process.env.VITE_SUPABASE_ANON_KEY = 'fake-anon-key'
process.env.VITE_API_BASE_URL = API

const b64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
const expiresAt = Math.floor(NOW.getTime() / 1000) + 24 * 3600
const accessToken = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: ADMIN_USER.id, role: 'authenticated', exp: expiresAt })}.fake`
const session = { access_token: accessToken, refresh_token: 'fake-refresh', token_type: 'bearer', expires_in: 86400, expires_at: expiresAt, user: ADMIN_USER }
const storageKey = `sb-${new URL(SUPABASE).hostname.split('.')[0]}-auth-token`

const unmocked = new Set()

const json = (route, body, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) })

async function handle(route, appOrigin) {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } })
    }
    if (url.origin === appOrigin) return route.continue()
    if (url.origin === new URL(SUPABASE).origin) {
        if (url.pathname === '/auth/v1/user') return json(route, ADMIN_USER)
        if (url.pathname === '/auth/v1/token') return json(route, session)
        unmocked.add(`${request.method()} ${url.pathname}`)
        return json(route, {}, 404)
    }
    if (url.href.startsWith(API)) {
        const key = `${request.method()} ${url.pathname.slice(new URL(API).pathname.length)}`
        if (key in ROUTES) return json(route, ROUTES[key])
        unmocked.add(key)
        return json(route, { detail: 'Not in the screenshot data.' }, 404)
    }
    if (ALLOWED_HOSTS.includes(url.hostname)) return route.continue()
    unmocked.add(`blocked ${url.origin}`)
    return route.abort()
}

async function main() {
    const { createServer } = await import('vite')
    const server = await createServer({ root: FRONTEND, logLevel: 'error', server: { port: 5199, strictPort: false } })
    await server.listen()
    const appUrl = server.resolvedUrls.local[0].replace(/\/$/, '')
    const appOrigin = new URL(appUrl).origin
    await mkdir(OUT, { recursive: true })

    const browser = await chromium.launch()
    const overflow = []
    try {
        for (const width of WIDTHS) {
            const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB', timezoneId: 'UTC', colorScheme: 'dark' })
            await context.route('**/*', (route) => handle(route, appOrigin))
            await context.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [storageKey, JSON.stringify(session)])
            const page = await context.newPage()
            await page.clock.setFixedTime(NOW)
            await page.goto(`${appUrl}/admin`)
            await page.getByText('Showing 1–25 of 59').waitFor({ timeout: 30_000 })
            await page.getByText('Model data up to').waitFor()
            await page.waitForLoadState('networkidle')
            await page.evaluate(() => document.fonts.ready)

            const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
            // Grow the window to the whole page: the sticky sidebar spans it and lazy images load.
            const height = await page.evaluate(() => document.documentElement.scrollHeight)
            await page.setViewportSize({ width, height })
            await page.waitForLoadState('networkidle')
            await page.waitForTimeout(300)
            if (extra > 0) overflow.push(`${width}px scrolls sideways by ${extra}px`)
            const file = path.join(OUT, `admin-${width}.png`)
            await page.screenshot({ path: file, fullPage: true })
            console.log(`${path.relative(path.resolve(FRONTEND, '..'), file)}${extra > 0 ? `  (overflow ${extra}px)` : ''}`)
            await context.close()
        }
    } finally {
        await browser.close()
        await server.close()
    }

    if (unmocked.size) console.log(`Requests without fake data (answered 404 or blocked):\n  ${[...unmocked].sort().join('\n  ')}`)
    if (overflow.length) {
        console.error(`Page-level horizontal scroll:\n  ${overflow.join('\n  ')}`)
        process.exit(1)
    }
}

main().catch((error) => {
    console.error(error)
    process.exit(1)
})
