// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Node's own (unconfigured) localStorage hides jsdom's: tests use an in-memory one, as elsewhere.
const memory = () => {
    const data = {}
    return { getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = String(v)), data }
}
const blocked = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } } // prettier-ignore
const storage = (value) => Object.defineProperty(window, 'localStorage', { value, configurable: true })

beforeEach(() => storage(memory()))
afterEach(() => window.history.replaceState(null, '', '/'))

/** The app loads at this address: the module reads it once, like a page load. */
const loadAt = (address) => {
    window.history.replaceState(null, '', address)
    vi.resetModules()
    return import('./lastUsed')
}

const BACK = '/welcome#access_token=from-google&expires_in=3600&refresh_token=r&token_type=bearer&provider_token=g'
const returning = { created_at: '2026-11-20T10:00:00.12Z', last_sign_in_at: '2026-12-28T09:30:00.5Z', email: 'fan@club.com' }
const session = (token, user = returning) => ({ access_token: token, user })

describe('last used: Google', () => {
    it('is saved once the token in the address has become a session, as the one word', async () => {
        const { readLastUsed, rememberGoogleSignIn } = await loadAt(BACK)
        expect(readLastUsed()).toBeNull() // coming back is not enough
        rememberGoogleSignIn(null)
        expect(readLastUsed()).toBeNull()
        rememberGoogleSignIn(session('from-google'))
        expect(readLastUsed()).toBe('google')
        expect(window.localStorage.data).toEqual({ 'fifa-iq-last-used': 'google' })
    })

    it('only once: the same session announced again changes nothing', async () => {
        const { readLastUsed, rememberGoogleSignIn, saveLastUsed } = await loadAt(BACK)
        rememberGoogleSignIn(session('from-google'))
        saveLastUsed('email')
        rememberGoogleSignIn(session('from-google')) // the tab is in focus again
        expect(readLastUsed()).toBe('email')
    })

    it.each([
        ['a reload', '/welcome', session('from-google')],
        ['a saved session on another page', '/dashboard', session('saved')],
        ['a renewed session', BACK, session('renewed')],
        ['a failed sign-in, with an older session still here', '/welcome#error=access_denied', session('saved')],
        ['a token Supabase refused, with an older session still here', BACK, session('saved')],
        ['a confirmation link', '/login#access_token=from-link&type=signup', session('from-link')],
        ['a password reset link', '/reset-password#access_token=from-link&type=recovery', session('from-link')],
        ['a new account', BACK, session('from-google', { created_at: '2026-12-28T09:30:00.1Z', last_sign_in_at: '2026-12-28T09:30:00.4Z' })],
        ['a session without dates', BACK, session('from-google', {})],
    ])('is not saved after %s', async (_, address, next) => {
        const { readLastUsed, rememberGoogleSignIn } = await loadAt(address)
        rememberGoogleSignIn(next)
        expect(readLastUsed()).toBeNull()
    })
})

describe('last used: storage', () => {
    it('reads nothing but the two words', async () => {
        const { readLastUsed } = await loadAt('/login')
        window.localStorage.setItem('fifa-iq-last-used', 'fan@club.com')
        expect(readLastUsed()).toBeNull()
    })

    it.each([['blocked', blocked], ['missing', undefined]])('works without localStorage (%s)', async (_, value) => {
        storage(value)
        const { readLastUsed, rememberGoogleSignIn, saveLastUsed } = await loadAt(BACK)
        saveLastUsed('email')
        rememberGoogleSignIn(session('from-google'))
        expect(readLastUsed()).toBeNull()
    })
})
