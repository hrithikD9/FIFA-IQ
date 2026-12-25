import { cleanup, configure } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'

// How long waitFor() and findBy...() wait at most. The usual second is too short on a very busy computer.
configure({ asyncUtilTimeout: 4000 })

// Tests never use the real Supabase project: every test gets a signed-out fake
// client (tests that need auth pass their own through the auth context).
vi.mock('../services/supabaseClient', () => {
    const none = { data: { session: null, user: null }, error: null }
    return {
        supabase: {
            auth: {
                getSession: vi.fn(async () => none),
                getUser: vi.fn(async () => none),
                refreshSession: vi.fn(async () => none),
                onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
                resetPasswordForEmail: vi.fn(async () => ({ data: {}, error: null })),
                resend: vi.fn(async () => ({ data: {}, error: null })),
                signInWithOAuth: vi.fn(async () => ({ data: {}, error: null })),
                signInWithPassword: vi.fn(async () => none),
                signOut: vi.fn(async () => ({ error: null })),
                signUp: vi.fn(async () => none),
                updateUser: vi.fn(async () => none),
            },
        },
    }
})

// No network in tests: any fetch or XMLHttpRequest fails the test that made it.
const xhrCalls = []
class BlockedXhr {
    open(method, url) {
        xhrCalls.push(url)
    }
    setRequestHeader() {}
    send() {
        throw new Error('Network call in a test (XMLHttpRequest)')
    }
}

beforeEach(() => {
    xhrCalls.length = 0
    vi.stubGlobal('fetch', vi.fn(async (url) => Promise.reject(new Error(`Network call in a test: ${url}`))))
    vi.stubGlobal('XMLHttpRequest', BlockedXhr)
})

afterEach(() => {
    const calls = [...(globalThis.fetch.mock?.calls ?? []), ...xhrCalls.map((url) => [url])]
    vi.unstubAllGlobals()
    // Unmount rendered components between tests.
    cleanup()
    if (calls.length) throw new Error(`Unexpected network call(s) in this test: ${calls.map((c) => String(c[0])).join(', ')}`)
})
