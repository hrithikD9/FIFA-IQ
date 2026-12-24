import { afterEach, expect, it, vi } from 'vitest'
import { setModerator } from './dashboardApi'
import { supabase } from './supabaseClient'

afterEach(() => vi.unstubAllGlobals())

it.each([[true, 'PUT'], [false, 'DELETE']])('moderator %s uses %s', async (on, method) => {
    supabase.auth.getSession.mockResolvedValueOnce({ data: { session: { access_token: 'token' } } })
    const fetch = vi.fn(async () => new Response('{"role":"user"}', { status: 200 }))
    vi.stubGlobal('fetch', fetch)
    expect(await setModerator('some-id', on)).toEqual({ role: 'user' })
    const [url, options] = fetch.mock.calls[0]
    expect([options.method, url.replace(/^.*\/api\/v1/, '')]).toEqual([method, '/admin/users/some-id/moderator'])
})
