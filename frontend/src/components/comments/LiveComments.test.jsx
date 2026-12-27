// @vitest-environment jsdom
import React from 'react'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContextObject } from '../../context/useAuth'
import { ApiError } from '../../services/api'
import { deleteComment, fetchComments, likeComment, postComment } from '../../services/commentsApi'
import CommentsSection from './CommentsSection'
import TopCommentsSlot from './TopCommentsSlot'
import { confirm, render } from '../../test/confirm'

// Comments through Realtime, with a fake Supabase client.

vi.mock('../../services/commentsApi', () => ({ fetchComments: vi.fn(), postComment: vi.fn(), deleteComment: vi.fn(), likeComment: vi.fn(), unlikeComment: vi.fn() }))

const match = (id) => ({ id, home_team: { id: 81, name: 'FC Barcelona', short_name: 'Barça' }, away_team: { id: 92, name: 'Real Sociedad' } })
const USER = { id: 'me-1', fullName: 'Dipto Dev Nath', avatarUrl: null }

const comment = (id, extra = {}) => ({
    id, body: `Comment ${id}`, author_name: `Fan ${id}`, author_avatar: null, fan_team_id: null, like_count: 0,
    created_at: new Date().toISOString(), edited_at: null, is_mine: false, liked_by_me: false, ...extra,
})
/** The database row Realtime sends. */
const row = (id, extra = {}) => {
    const full = { ...comment(id), external_match_id: 7, ...extra }
    delete full.is_mine
    delete full.liked_by_me
    return full
}
const page = (comments, total = comments.length, top = []) => ({ top, comments, total })

const fakeSupabase = () => {
    const channels = []
    return {
        channels,
        active: () => channels.filter((c) => !c.removed),
        channel: vi.fn((topic) => {
            const ch = {
                topic,
                listeners: [],
                on: vi.fn((_, change, cb) => {
                    ch.listeners.push({ change, cb })
                    return ch
                }),
                subscribe: vi.fn((cb) => Object.assign(ch, { status: cb })),
            }
            channels.push(ch)
            return ch
        }),
        removeChannel: vi.fn((ch) => {
            ch.removed = true
        }),
    }
}

let supabase
const send = (eventType, record) =>
    act(async () => {
        const { cb } = supabase.active()[0].listeners.find((l) => l.change.event === eventType)
        cb({ eventType, new: eventType === 'DELETE' ? {} : record, old: eventType === 'INSERT' ? {} : { id: record.id } })
    })
const status = (state) => act(async () => supabase.active()[0].status(state))
const tree = (id = 7) => (
    <AuthContextObject.Provider value={{ user: USER, supabase }}>
        <TopCommentsSlot />
        <MemoryRouter>
            <CommentsSection key={id} match={match(id)} />
        </MemoryRouter>
    </AuthContextObject.Provider>
)
const show = async () => {
    const view = render(tree())
    await waitFor(() => expect(document.querySelector('[data-loading]')).toBeNull())
    await status('SUBSCRIBED')
    return view
}
const list = () => screen.getByRole('region', { name: /^All fan comments/ })
const texts = (where = list()) => within(where).queryAllByRole('listitem').map((li) => li.querySelector('p').textContent)
const total = () => within(list()).getByRole('heading', { level: 2 }).textContent
const like = (text) => within(within(list()).getByText(text).closest('li')).getByRole('button', { name: /likes?\. Like/ })
const becomeVisible = () => act(async () => document.dispatchEvent(new Event('visibilitychange')))

beforeEach(() => {
    vi.resetAllMocks()
    supabase = fakeSupabase()
    fetchComments.mockResolvedValue(page([comment(2), comment(1)]))
})
afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
})

describe('the channel', () => {
    it('is one per match: new and changed comments of this match, and all deletions', async () => {
        await show()
        expect(supabase.channels).toHaveLength(1)
        expect(supabase.channels[0].topic).toMatch(/^comments:7:/)
        expect(supabase.channels[0].listeners.map((l) => l.change)).toEqual([
            { schema: 'public', event: 'INSERT', table: 'match_comments', filter: 'external_match_id=eq.7' },
            { schema: 'public', event: 'UPDATE', table: 'match_comments', filter: 'external_match_id=eq.7' },
            { schema: 'public', event: 'DELETE', table: 'match_comments' },
        ])
        await send('INSERT', row(3)) // a render with new handlers doesn't join again
        expect(supabase.channels).toHaveLength(1)
    })

    it('is left for another match and on leaving the page', async () => {
        const view = await show()
        view.rerender(tree(8))
        expect(supabase.active().map((c) => c.topic.split(':')[1])).toEqual(['8'])
        view.unmount()
        expect(supabase.active()).toEqual([])
        const asked = fetchComments.mock.calls.length
        await becomeVisible()
        expect(fetchComments).toHaveBeenCalledTimes(asked)
    })
})

describe('changes by other people', () => {
    it('a new comment shows on top at once, in the count and the strip too, without an Edit button', async () => {
        await show()
        await send('INSERT', row(3, { fan_team_id: 81 }))
        expect(texts()).toEqual(['Comment 3', 'Comment 2', 'Comment 1'])
        expect(total()).toBe('All fan comments · 3')
        expect(texts(screen.getByRole('region', { name: 'Top fan comments' }))).toEqual(['Comment 3', 'Comment 2'])
        expect(screen.getByRole('button', { name: 'See all (3) fan comments' })).toBeTruthy()
        expect(screen.queryByRole('button', { name: 'Edit your comment' })).toBeNull()
        expect(fetchComments).toHaveBeenCalledTimes(1)
    })

    it('the first comment on a match brings the strip', async () => {
        fetchComments.mockResolvedValue(page([]))
        await show()
        expect(screen.queryByRole('region', { name: 'Top fan comments' })).toBeNull()
        await send('INSERT', row(1))
        expect(screen.getByRole('region', { name: 'Top fan comments' })).toBeTruthy()
    })

    it('likes and edits update the comment; your own like stays yours', async () => {
        fetchComments.mockResolvedValue(page([comment(2), comment(1, { like_count: 1, liked_by_me: true })]))
        await show()
        await send('UPDATE', row(1, { like_count: 2, body: 'Changed', edited_at: new Date().toISOString() }))
        expect(texts()).toEqual(['Comment 2', 'Changed'])
        expect(like('Changed').textContent).toBe('2')
        expect(like('Changed').getAttribute('aria-pressed')).toBe('true')
        expect(within(list()).getByText(/edited/)).toBeTruthy()
    })

    it('keep the "Most liked" order', async () => {
        await show()
        fetchComments.mockResolvedValue(page([comment(1, { like_count: 3 }), comment(2, { like_count: 1 })]))
        await userEvent.click(screen.getByRole('radio', { name: 'Most liked' }))
        await send('INSERT', row(3))
        expect(texts()).toEqual(['Comment 1', 'Comment 2', 'Comment 3'])
        await send('UPDATE', row(3, { like_count: 2 }))
        expect(texts()).toEqual(['Comment 1', 'Comment 3', 'Comment 2'])
    })

    it('a deleted comment goes; ids of other matches are ignored', async () => {
        await show()
        await send('DELETE', { id: 999 })
        expect(total()).toBe('All fan comments · 2')
        await send('DELETE', { id: 2 })
        expect(texts()).toEqual(['Comment 1'])
        expect(total()).toBe('All fan comments · 1')
        expect(fetchComments).toHaveBeenCalledTimes(1)
    })

    it('ask the server for the next best when a top comment goes and more aren’t loaded', async () => {
        const top = [comment(5, { like_count: 9 }), comment(4, { like_count: 8 })]
        fetchComments.mockResolvedValue(page([comment(20)], 12, top))
        await show()
        fetchComments.mockResolvedValue(page([comment(20)], 11, [top[1], comment(3, { like_count: 7 })]))
        await send('DELETE', { id: 5 })
        expect(texts(screen.getByRole('region', { name: 'Top fan comments' }))).toEqual(['Comment 4', 'Comment 3'])
        expect(fetchComments).toHaveBeenCalledTimes(2)
    })

    it('while the list loads, are kept when the answer is older', async () => {
        await show()
        let answer
        fetchComments.mockReturnValue(new Promise((resolve) => (answer = resolve)))
        await userEvent.click(screen.getByRole('radio', { name: 'Most liked' }))
        await send('INSERT', row(3))
        await send('DELETE', { id: 1 })
        await act(async () => answer(page([comment(2), comment(1)])))
        expect(texts()).toEqual(['Comment 3', 'Comment 2'])
        expect(total()).toBe('All fan comments · 2')
        expect(fetchComments).toHaveBeenCalledTimes(2) // not asked again for every change
    })
})

describe('your own changes, which also come back through Realtime', () => {
    const mine = comment(3, { body: 'Visca!', is_mine: true })
    const write = async () => {
        await userEvent.type(screen.getByLabelText(/Your opinion/), 'Visca!')
        await userEvent.click(screen.getByRole('button', { name: 'Post comment' }))
    }

    it.each(['after', 'before'])('a new comment shows once when Realtime brings it %s the answer', async (when) => {
        let answer
        postComment.mockReturnValue(new Promise((resolve) => (answer = resolve)))
        await show()
        await write()
        const event = () => send('INSERT', row(3, { body: 'Visca!' }))
        if (when === 'before') await event()
        await act(async () => answer(mine))
        if (when === 'after') await event()
        expect(texts()).toEqual(['Visca!', 'Comment 2', 'Comment 1'])
        expect(total()).toBe('All fan comments · 3')
        expect(within(list()).getAllByRole('button', { name: 'Edit your comment' })).toHaveLength(1)
    })

    it('a comment from this tab is known as the user’s own, also when the loaded list doesn’t have it yet', async () => {
        postComment.mockResolvedValue(mine)
        await show()
        await write()
        await userEvent.click(screen.getByRole('radio', { name: 'Most liked' })) // an answer without it
        await waitFor(() => expect(texts()).toEqual(['Comment 2', 'Comment 1']))
        await send('INSERT', row(3, { body: 'Visca!' }))
        await send('INSERT', row(4))
        expect(texts()).toEqual(['Comment 4', 'Visca!', 'Comment 2', 'Comment 1'])
        const [other, own] = within(list()).getAllByRole('listitem')
        expect(within(own).getByRole('button', { name: 'Edit your comment' })).toBeTruthy()
        expect(within(other).queryByRole('button', { name: 'Edit your comment' })).toBeNull()
    })

    it('a deleted comment is counted once', async () => {
        confirm.mockReturnValue(true)
        fetchComments.mockResolvedValue(page([mine, comment(2), comment(1)]))
        let answer
        deleteComment.mockReturnValue(new Promise((resolve) => (answer = resolve)))
        await show()
        await userEvent.click(screen.getByRole('button', { name: 'Delete your comment' }))
        await send('DELETE', { id: 3 })
        await act(async () => answer(null))
        expect(total()).toBe('All fan comments · 2')
    })

    it('a refused like goes back to the count with the likes others gave meanwhile', async () => {
        let refuse
        likeComment.mockReturnValue(new Promise((_, reject) => (refuse = reject)))
        await show()
        await userEvent.click(like('Comment 1'))
        expect(like('Comment 1').textContent).toBe('1')
        await send('UPDATE', row(1, { like_count: 4 }))
        await act(async () => refuse(new ApiError('Too many', 429, { detail: 'Too many' })))
        expect(like('Comment 1').textContent).toBe('4')
        expect(like('Comment 1').getAttribute('aria-pressed')).toBe('false')
    })
})

describe('loading again', () => {
    it('after a rejoin and when the tab is visible again, without dimming the list; not on a timer', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        await show()
        expect(fetchComments).toHaveBeenCalledTimes(1) // the first join has no gap
        await act(async () => vi.advanceTimersByTime(10 * 60_000))
        expect(fetchComments).toHaveBeenCalledTimes(1)

        fetchComments.mockResolvedValue(page([comment(3), comment(2)]))
        await status('CHANNEL_ERROR')
        await act(async () => vi.advanceTimersByTime(2000))
        expect(fetchComments).toHaveBeenCalledTimes(1)
        await status('SUBSCRIBED')
        expect(fetchComments).toHaveBeenCalledTimes(2)
        expect(texts()).toEqual(['Comment 3', 'Comment 2'])

        let answer
        fetchComments.mockReturnValue(new Promise((resolve) => (answer = resolve)))
        await becomeVisible()
        expect(fetchComments).toHaveBeenCalledTimes(3)
        expect(within(list()).getByRole('list').getAttribute('aria-busy')).toBe('false')
        await act(async () => answer(page([comment(4)])))
        expect(texts()).toEqual(['Comment 4'])

        vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
        await becomeVisible()
        expect(fetchComments).toHaveBeenCalledTimes(3)
    })

    it('keeps the list, without an error, if that fails', async () => {
        await show()
        fetchComments.mockRejectedValue(new TypeError('Failed to fetch'))
        await becomeVisible()
        expect(texts()).toEqual(['Comment 2', 'Comment 1'])
        expect(screen.queryByRole('alert')).toBeNull()
    })

    it('asks for as many as are shown, so none disappear', async () => {
        fetchComments.mockResolvedValue(page(Array.from({ length: 20 }, (_, i) => comment(20 - i)), 40))
        await show()
        await send('INSERT', row(41))
        await becomeVisible()
        expect(fetchComments.mock.lastCall[1].limit).toBe(21)
    })
})

it('"Show more" moves focus to the first added comment, also when a new one arrives meanwhile', async () => {
    const all = Array.from({ length: 25 }, (_, i) => comment(25 - i))
    fetchComments.mockResolvedValue(page(all.slice(0, 20), 25))
    await show()
    let answer
    fetchComments.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await userEvent.click(screen.getByRole('button', { name: 'Show more' }))
    await send('INSERT', row(26))
    await act(async () => answer(page(all, 25)))
    expect(document.activeElement.querySelector('p').textContent).toBe('Comment 5')
})
