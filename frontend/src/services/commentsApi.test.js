import { afterEach, expect, it, vi } from 'vitest'
import { changeMute, clearCommentReports, endMute, fetchHiddenProfiles, fetchMutes, fetchReplies, hideProfile, likeComment, muteAuthor, postComment, removeComment, reportComment, showProfile, unlikeComment, updateMyClub } from './commentsApi'
import { supabase } from './supabaseClient'

afterEach(() => vi.unstubAllGlobals())

it.each([
    [fetchReplies, undefined, '/comments/5/replies'],
    [likeComment, 'PUT', '/comments/5/like'],
    [unlikeComment, 'DELETE', '/comments/5/like'],
    [reportComment, 'POST', '/comments/5/report'],
    [removeComment, 'DELETE', '/admin/comments/5'],
    [clearCommentReports, 'DELETE', '/admin/comments/5/reports'],
    [endMute, 'DELETE', '/admin/mutes/5'],
    [updateMyClub, 'PUT', '/comments/my-club'],
    [fetchHiddenProfiles, undefined, '/admin/profiles/hidden'],
    [hideProfile, 'PUT', '/admin/profiles/5/hidden'],
    [showProfile, 'DELETE', '/admin/profiles/5/hidden'],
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

it('muting, and changing a mute, say for how many hours', async () => {
    supabase.auth.getSession.mockResolvedValue({ data: { session: { access_token: 'token' } } })
    const fetch = vi.fn(async () => new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetch)
    await muteAuthor(5, 24)
    await fetchMutes()
    await changeMute(4, 168)
    const [[url, options], [listUrl, listOptions], [changeUrl, changed]] = fetch.mock.calls
    expect([options.method, url.replace(/^.*\/api\/v1/, ''), JSON.parse(options.body)]).toEqual(['PUT', '/admin/comments/5/mute', { hours: 24 }])
    expect([listOptions.method, listUrl.replace(/^.*\/api\/v1/, '')]).toEqual([undefined, '/admin/mutes'])
    expect([changed.method, changeUrl.replace(/^.*\/api\/v1/, ''), JSON.parse(changed.body)]).toEqual(['PATCH', '/admin/mutes/4', { hours: 168 }])
})
