// @vitest-environment jsdom
import React from 'react'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContextObject } from '../../context/useAuth'
import { ApiError } from '../../services/api'
import { deleteComment, editComment, fetchComments, fetchReplies, likeComment, removeComment, reportComment } from '../../services/commentsApi'
import CommentsSection from './CommentsSection'
import TopCommentsSlot from './TopCommentsSlot'

// Replies under a comment: opening them, their buttons, live changes and links to one.

vi.mock('../../services/commentsApi', () => ({
    fetchComments: vi.fn(), fetchReplies: vi.fn(), editComment: vi.fn(), deleteComment: vi.fn(), removeComment: vi.fn(),
    likeComment: vi.fn(), unlikeComment: vi.fn(), reportComment: vi.fn(),
}))

const MATCH = { id: 7, home_team: { id: 81, name: 'FC Barcelona', short_name: 'Barça' }, away_team: { id: 92, name: 'Real Sociedad' } }
const USER = { id: 'me-1', fullName: 'Dipto Dev Nath', avatarUrl: null }
const comment = (id, extra = {}) => ({
    id, parent_id: null, body: `Comment ${id}`, author_name: `Fan ${id}`, author_avatar: null, fan_team_id: null, like_count: 0, reply_count: 0,
    created_at: new Date().toISOString(), edited_at: null, is_mine: false, liked_by_me: false, ...extra,
})
const reply = (id, parent_id = 1, extra = {}) => comment(id, { parent_id, body: `Reply ${id}`, ...extra })
/** The database row Realtime sends. */
const row = (full, user_id = 'secret-user-id') => {
    const sent = { ...full, external_match_id: 7, user_id }
    delete sent.is_mine
    delete sent.liked_by_me
    return sent
}
const page = (comments, extra = {}) => ({ top: comments.slice(0, 2), comments, total: comments.length, can_moderate: false, ...extra })
const answer = (replies, total = replies.length) => ({ replies, total })
const refusal = (status, detail) => new ApiError(detail, status, { detail })
const later = () => {
    let settle
    const promise = new Promise((resolve, reject) => (settle = { resolve, reject }))
    return { promise, resolve: (v) => act(async () => settle.resolve(v)), reject: (e) => act(async () => settle.reject(e)) }
}

let channel, scrolled
const supabase = {
    channel: () => {
        channel = { listeners: {}, on: (_, change, cb) => ((channel.listeners[change.event] = cb), channel), subscribe: (cb) => ((channel.status = cb), channel) }
        return channel
    },
    removeChannel: () => {},
}
const send = (eventType, record) =>
    act(async () => channel.listeners[eventType]({ eventType, new: eventType === 'DELETE' ? {} : record, old: eventType === 'INSERT' ? {} : { id: record.id } }))

const show = async (address = '/results/7') => {
    render(
        <AuthContextObject.Provider value={{ user: USER, supabase }}>
            <TopCommentsSlot />
            <MemoryRouter initialEntries={[address]}>
                <Link to="/results/7#comment-1-reply-9">Reply 9 link</Link>
                <CommentsSection match={MATCH} />
            </MemoryRouter>
        </AuthContextObject.Provider>,
    )
    await waitFor(() => expect(section().querySelector('li')).toBeTruthy())
}
const section = () => screen.getByRole('region', { name: /^All fan comments/ })
const item = (text) => within(section()).getByText(text).closest('li')
const thread = () => screen.queryByRole('list', { name: 'Replies to Fan 1' })
const texts = () => within(thread()).getAllByRole('listitem').map((li) => li.querySelector('p').textContent)
const button = (name, where = section()) => within(where).getByRole('button', { name })
const VIEW = /^View \d+ repl(y|ies) to comment by Fan 1$/
const open = async () => {
    await userEvent.click(button(VIEW))
    await waitFor(() => expect(thread()).toBeTruthy())
}
const announced = () => within(section()).getByRole('status').textContent

beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    scrolled = []
    Element.prototype.scrollIntoView = function scrollIntoView() {
        scrolled.push(this)
    }
    fetchComments.mockResolvedValue(page([comment(2), comment(1, { reply_count: 2 })]))
    fetchReplies.mockResolvedValue(answer([reply(5), reply(8)]))
})
afterEach(() => {
    vi.restoreAllMocks()
    delete Element.prototype.scrollIntoView
})

describe('the replies to a comment', () => {
    it('open under it, oldest first, and close again', async () => {
        await show()
        expect(fetchReplies).not.toHaveBeenCalled()
        expect(screen.getAllByRole('button', { name: /^View/ })).toHaveLength(1) // not on a comment without replies, nor in the strip
        expect(button(VIEW).textContent).toBe('View 2 replies')
        expect(button(VIEW).getAttribute('aria-expanded')).toBe('false')
        await open()
        expect(fetchReplies.mock.calls).toEqual([[1]])
        expect(item('Comment 1').contains(thread())).toBe(true)
        expect(texts()).toEqual(['Reply 5', 'Reply 8'])
        expect(within(section()).getByRole('heading', { level: 2 }).textContent).toBe('All fan comments · 2')
        const hide = button('Hide replies to comment by Fan 1')
        expect(hide.getAttribute('aria-expanded')).toBe('true')
        expect(document.activeElement).toBe(hide)
        await userEvent.click(hide)
        expect(thread()).toBeNull()
        expect(button(VIEW)).toBeTruthy()
    })

    it('has no way to reply yet', async () => {
        await show()
        await open()
        expect(screen.queryByRole('button', { name: /^reply/i })).toBeNull()
        expect(screen.getAllByRole('textbox')).toHaveLength(1)
    })

    it('says "1 reply", and when only the latest are shown', async () => {
        fetchComments.mockResolvedValue(page([comment(1, { reply_count: 1 })]))
        fetchReplies.mockResolvedValue(answer([reply(5)], 201))
        await show()
        expect(button(VIEW).textContent).toBe('View 1 reply')
        await open()
        expect(screen.getByText('Showing the latest replies.')).toBeTruthy()
    })

    it('says why they couldn’t load, and tries again', async () => {
        fetchReplies.mockRejectedValueOnce(refusal(503, 'Comments aren’t available right now.'))
        await show()
        await userEvent.click(button(VIEW))
        expect((await screen.findByRole('alert')).textContent).toContain('Comments aren’t available right now.')
        await userEvent.click(button('Try again'))
        await waitFor(() => expect(texts()).toEqual(['Reply 5', 'Reply 8']))
        expect(screen.queryByRole('alert')).toBeNull()
    })

    it('stay closed when closed before they arrive', async () => {
        const wait = later()
        fetchReplies.mockReturnValue(wait.promise)
        await show()
        await userEvent.click(button(VIEW))
        await userEvent.click(button(/^Hide replies/))
        await wait.resolve(answer([reply(5)]))
        expect(thread()).toBeNull()
        expect(button(VIEW)).toBeTruthy()
    })

    it('opened again, an older answer that comes late is ignored', async () => {
        const slow = later()
        fetchReplies.mockReturnValueOnce(slow.promise)
        await show()
        await userEvent.click(button(VIEW))
        await userEvent.click(button(/^Hide replies/))
        await open()
        await slow.resolve(answer([reply(5)]))
        expect(texts()).toEqual(['Reply 5', 'Reply 8'])
    })

    it('stay open when the list loads again', async () => {
        await show()
        await open()
        await userEvent.click(screen.getByRole('radio', { name: 'Most liked' }))
        await waitFor(() => expect(fetchComments).toHaveBeenCalledTimes(2))
        expect(texts()).toEqual(['Reply 5', 'Reply 8'])
    })
})

describe('the buttons on a reply', () => {
    it('like it, and take the like back when refused', async () => {
        likeComment.mockResolvedValueOnce({ id: 5, like_count: 1, liked_by_me: true })
        await show()
        await open()
        await userEvent.click(button('0 likes. Like reply by Fan 5'))
        await waitFor(() => expect(button('1 like. Like reply by Fan 5').getAttribute('aria-pressed')).toBe('true'))
        likeComment.mockRejectedValueOnce(refusal(429, 'Too many likes at once.'))
        await userEvent.click(button('0 likes. Like reply by Fan 8'))
        expect((await within(item('Reply 8')).findByRole('alert')).textContent).toBe('Too many likes at once.')
        expect(button('0 likes. Like reply by Fan 8')).toBeTruthy()
    })

    it('report it', async () => {
        reportComment.mockResolvedValue(null)
        await show()
        await open()
        await userEvent.click(button('Report reply by Fan 5'))
        expect(window.confirm).toHaveBeenCalledWith('Report this reply to the admins?')
        expect(button('Reported reply by Fan 5').disabled).toBe(true)
        expect(announced()).toBe('Reply reported.')
    })

    it('edit your own', async () => {
        fetchReplies.mockResolvedValue(answer([reply(5, 1, { is_mine: true })]))
        editComment.mockResolvedValue(reply(5, 1, { is_mine: true, body: 'Better', edited_at: new Date().toISOString() }))
        await show()
        await open()
        await userEvent.click(button('Edit your reply'))
        const box = screen.getByLabelText('Edit your reply')
        await userEvent.clear(box)
        await userEvent.type(box, 'Better')
        await userEvent.click(button('Save'))
        await waitFor(() => expect(texts()).toEqual(['Better']))
        expect(editComment).toHaveBeenCalledWith(5, 'Better')
        expect(within(item('Better')).getByText(/edited/)).toBeTruthy()
        expect(announced()).toBe('Reply updated.')
    })

    it('delete your own: focus goes to the next one, then to the comment, and the count follows', async () => {
        fetchReplies.mockResolvedValue(answer([reply(5, 1, { is_mine: true }), reply(8, 1, { is_mine: true })]))
        deleteComment.mockResolvedValue(null)
        await show()
        await open()
        await userEvent.click(button('Delete your reply', item('Reply 5')))
        expect(window.confirm).toHaveBeenCalledWith('Delete this reply? This can’t be undone.')
        await waitFor(() => expect(texts()).toEqual(['Reply 8']))
        expect(document.activeElement).toBe(item('Reply 8'))
        expect(announced()).toBe('Reply deleted.')
        await userEvent.click(button('Delete your reply'))
        await waitFor(() => expect(thread()).toBeNull())
        expect(screen.queryByRole('button', { name: /View|Hide/ })).toBeNull()
        expect(document.activeElement).toBe(item('Comment 1'))
        expect(within(section()).getByRole('heading', { level: 2 }).textContent).toBe('All fan comments · 2')
    })

    it('Remove appears where the server allows it, and a hidden reply is marked', async () => {
        fetchComments.mockResolvedValue(page([comment(1, { reply_count: 1 })], { can_moderate: true }))
        fetchReplies.mockResolvedValue(answer([reply(5, 1, { hidden_reports: 3 })]))
        removeComment.mockResolvedValue(null)
        await show()
        await open()
        expect(within(thread()).getByText('Hidden (3 reports)')).toBeTruthy()
        await userEvent.click(button('Remove reply by Fan 5'))
        expect(window.confirm).toHaveBeenCalledWith('Remove this reply for everyone? This can’t be undone.')
        await waitFor(() => expect(thread()).toBeNull())
        expect(removeComment).toHaveBeenCalledWith(5)
        expect(announced()).toBe('Reply removed.')
    })
})

it('deleting a comment says that its replies go too', async () => {
    fetchComments.mockResolvedValue(page([comment(1, { reply_count: 2, is_mine: true })]))
    window.confirm.mockReturnValue(false)
    await show()
    await userEvent.click(button('Delete your comment'))
    expect(window.confirm).toHaveBeenCalledWith('Delete this comment and its 2 replies? This can’t be undone.')
    expect(deleteComment).not.toHaveBeenCalled()
})

describe('live changes', () => {
    it('a new reply appears in the open thread, and never in the list, the strip or the total', async () => {
        await show()
        await open()
        await send('INSERT', row(reply(9)))
        await send('UPDATE', row(comment(1, { reply_count: 3 })))
        expect(texts()).toEqual(['Reply 5', 'Reply 8', 'Reply 9'])
        expect(within(section()).getByRole('heading', { level: 2 }).textContent).toBe('All fan comments · 2')
        expect(screen.getAllByText('Reply 9')).toHaveLength(1)
        await userEvent.click(button(/^Hide replies/))
        expect(button(VIEW).textContent).toBe('View 3 replies')
        expect(document.body.innerHTML).not.toContain('secret-user-id')
    })

    it('the first reply brings the button to a comment without any', async () => {
        await show()
        await send('INSERT', row(reply(9, 2)))
        await send('UPDATE', row(comment(2, { reply_count: 1 })))
        expect(button('View 1 reply to comment by Fan 2')).toBeTruthy()
        expect(screen.queryByText('Reply 9')).toBeNull()
    })

    it('likes and deletions reach the open thread', async () => {
        await show()
        await open()
        await send('UPDATE', row(reply(5, 1, { like_count: 4 })))
        await send('DELETE', { id: 8 })
        expect(texts()).toEqual(['Reply 5'])
        expect(button('4 likes. Like reply by Fan 5')).toBeTruthy()
    })

    it('what arrives while the replies load isn’t lost', async () => {
        const wait = later()
        fetchReplies.mockReturnValue(wait.promise)
        await show()
        await userEvent.click(button(VIEW))
        await send('INSERT', row(reply(9)))
        await send('DELETE', { id: 5 })
        await wait.resolve(answer([reply(5), reply(8)]))
        expect(texts()).toEqual(['Reply 8', 'Reply 9'])
    })

    it('an answer from before your own like is asked for again', async () => {
        likeComment.mockResolvedValue({ id: 5, like_count: 1, liked_by_me: true })
        await show()
        await open()
        const wait = later()
        fetchReplies.mockReturnValueOnce(wait.promise)
        await act(async () => document.dispatchEvent(new Event('visibilitychange')))
        await userEvent.click(button('0 likes. Like reply by Fan 5'))
        fetchReplies.mockResolvedValue(answer([reply(5, 1, { like_count: 1, liked_by_me: true }), reply(8)]))
        await wait.resolve(answer([reply(5), reply(8)]))
        expect(button('1 like. Like reply by Fan 5').getAttribute('aria-pressed')).toBe('true')
        expect(fetchReplies).toHaveBeenCalledTimes(3)
    })

    it('after a gap the open thread loads again; the replies stay if that fails', async () => {
        await show()
        await act(async () => channel.status('SUBSCRIBED'))
        await open()
        fetchReplies.mockResolvedValueOnce(answer([reply(5), reply(8), reply(9)]))
        await act(async () => channel.status('SUBSCRIBED')) // joined again
        expect(texts()).toEqual(['Reply 5', 'Reply 8', 'Reply 9'])
        fetchReplies.mockRejectedValueOnce(new Error('offline'))
        await act(async () => document.dispatchEvent(new Event('visibilitychange')))
        expect(fetchReplies).toHaveBeenCalledTimes(3)
        expect(texts()).toEqual(['Reply 5', 'Reply 8', 'Reply 9'])
        expect(screen.queryByRole('alert')).toBeNull()
    })
})

describe('a link to one reply', () => {
    const GONE = 'That reply is no longer there.'

    it('opens its thread, scrolls to it and moves focus there, once', async () => {
        await show('/results/7#comment-1-reply-8')
        await waitFor(() => expect(scrolled).toEqual([item('Reply 8')]))
        expect(document.activeElement).toBe(item('Reply 8'))
        await userEvent.click(button(/^Hide replies/))
        await userEvent.click(screen.getByRole('radio', { name: 'Most liked' }))
        await waitFor(() => expect(fetchComments).toHaveBeenCalledTimes(2))
        expect(scrolled).toHaveLength(1)
        expect(thread()).toBeNull()
        expect(screen.queryByText(GONE)).toBeNull()
    })

    it('finds a newer reply in a thread that is open already', async () => {
        await show()
        await open()
        fetchReplies.mockResolvedValue(answer([reply(5), reply(8), reply(9)]))
        await userEvent.click(screen.getByRole('link', { name: 'Reply 9 link' }))
        await waitFor(() => expect(scrolled).toEqual([item('Reply 9')]))
        expect(screen.queryByText(GONE)).toBeNull()
    })

    it('loads the rest when its comment isn’t among the first 20', async () => {
        const many = [...Array.from({ length: 29 }, (_, i) => comment(130 - i)), comment(1, { reply_count: 2 })]
        fetchComments.mockImplementation(async (_, { limit }) => ({ ...page(many.slice(0, limit)), total: 30 }))
        await show('/results/7#comment-1-reply-8')
        await waitFor(() => expect(scrolled).toEqual([item('Reply 8')]))
        expect(fetchComments.mock.calls.map(([, { limit }]) => limit)).toEqual([20, 200])
    })

    it('says so when the reply is gone', async () => {
        await show('/results/7#comment-1-reply-9')
        expect(await screen.findByText(GONE)).toBeTruthy()
        expect(scrolled).toEqual([screen.getByRole('heading', { name: /^All fan comments/ })])
    })

    it('says so when its comment is gone', async () => {
        await show('/results/7#comment-77-reply-9')
        expect(await screen.findByText('That comment is no longer there.')).toBeTruthy()
        expect(fetchReplies).not.toHaveBeenCalled()
    })

    it('stays at the comment, with "Try again", when the replies couldn’t load', async () => {
        fetchReplies.mockRejectedValue(refusal(503, 'Busy'))
        await show('/results/7#comment-1-reply-8')
        await waitFor(() => expect(scrolled).toEqual([item('Comment 1')]))
        expect(button('Try again')).toBeTruthy()
        expect(screen.queryByText(GONE)).toBeNull()
    })
})
