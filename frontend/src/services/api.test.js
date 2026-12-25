import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { authenticatedFetch } from './api'
import { supabase } from './supabaseClient'

const TRY_AGAIN = 'We couldn\'t check your sign-in right now. Please try again in a moment.'
const answer = (status, body) => new Response(JSON.stringify(body), { status })

beforeEach(() => {
    vi.clearAllMocks()
    supabase.auth.getSession.mockResolvedValueOnce({ data: { session: { access_token: 'old' } } })
})
afterEach(() => vi.unstubAllGlobals())

it('a failed sign-in check (503) leaves the session alone and gives the message to show', async () => {
    const fetch = vi.fn(async () => answer(503, { detail: TRY_AGAIN }))
    vi.stubGlobal('fetch', fetch)
    await expect(authenticatedFetch('/profile/')).rejects.toMatchObject({ status: 503, message: TRY_AGAIN })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(supabase.auth.refreshSession).not.toHaveBeenCalled()
    expect(supabase.auth.signOut).not.toHaveBeenCalled()
})

it('a refused token (401) is renewed, and the request sent once more', async () => {
    supabase.auth.refreshSession.mockResolvedValueOnce({ data: { session: { access_token: 'new' } } })
    const fetch = vi.fn().mockResolvedValueOnce(answer(401, { detail: 'no' })).mockResolvedValueOnce(answer(200, { ok: true }))
    vi.stubGlobal('fetch', fetch)
    expect(await authenticatedFetch('/profile/')).toEqual({ ok: true })
    expect(fetch.mock.calls.map(([, options]) => options.headers.get('Authorization'))).toEqual(['Bearer old', 'Bearer new'])
})
