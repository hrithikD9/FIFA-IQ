import { afterEach, expect, it, vi } from 'vitest'
import { clearCommentReports, fetchReplies, likeComment, postComment, removeComment, reportComment, unlikeComment } from './commentsApi'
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

it.each([
    [undefined, { body: 'Hi' }],
    [5, { body: 'Hi', reply_to: 5 }],
])('a new comment says what it answers, if anything (%s)', async (replyTo, sent) => {
    supabase.auth.getSession.mockResolvedValueOnce({ data: { session: { access_token: 'token' } } })
    const fetch = vi.fn(async () => new Response('{}', { status: 201 }))
    vi.stubGlobal('fetch', fetch)
    await postComment(7, 'Hi', replyTo)
    const [url, options] = fetch.mock.calls[0]
    expect([options.method, url.replace(/^.*\/api\/v1/, ''), JSON.parse(options.body)]).toEqual(['POST', '/comments/matches/7', sent])
})
