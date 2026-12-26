import { afterEach, expect, it, vi } from 'vitest'
import { fetchAuthorCard, fetchFanCard } from './fansApi'
import { supabase } from './supabaseClient'

afterEach(() => vi.unstubAllGlobals())

it.each([
    [fetchAuthorCard, 5, '/comments/5/author'],
    [fetchFanCard, 'p1', '/fans/p1'],
])('%o reads %s from %s', async (call, id, path) => {
    supabase.auth.getSession.mockResolvedValueOnce({ data: { session: { access_token: 'token' } } })
    const fetch = vi.fn(async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetch)
    await call(id)
    const [url, options] = fetch.mock.calls[0]
    expect([options.method, url.replace(/^.*\/api\/v1/, '')]).toEqual([undefined, path])
})
