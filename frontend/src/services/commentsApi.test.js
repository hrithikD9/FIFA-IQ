import { afterEach, expect, it, vi } from 'vitest'
import { clearCommentReports, fetchReplies, likeComment, removeComment, reportComment, unlikeComment } from './commentsApi'
import { supabase } from './supabaseClient'

afterEach(() => vi.unstubAllGlobals())

it.each([
    [fetchReplies, undefined, '/comments/5/replies'],
    [likeComment, 'PUT', '/comments/5/like'],
    [unlikeComment, 'DELETE', '/comments/5/like'],
    [reportComment, 'POST', '/comments/5/report'],
    [removeComment, 'DELETE', '/admin/comments/5'],
    [clearCommentReports, 'DELETE', '/admin/comments/5/reports'],
])('%o uses %s %s', async (call, method, path) => {
    supabase.auth.getSession.mockResolvedValueOnce({ data: { session: { access_token: 'token' } } })
    const fetch = vi.fn(async () => new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetch)
    await call(5)
    const [url, options] = fetch.mock.calls[0]
    expect([options.method, url.replace(/^.*\/api\/v1/, '')]).toEqual([method, path])
})
