// @vitest-environment jsdom
import React from 'react'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContextObject } from '../../context/useAuth'
import { ApiError } from '../../services/api'
import { editComment, endMute, fetchComments, fetchReplies, likeComment, muteAuthor, postComment } from '../../services/commentsApi'
import CommentsSection from './CommentsSection'
import TopCommentsSlot from './TopCommentsSlot'
import { asked, confirm, render } from '../../test/confirm'

// Muting and unmuting someone from their comments, and what a muted person sees.

vi.mock('../../services/commentsApi', () => ({
    fetchComments: vi.fn(), fetchReplies: vi.fn(), postComment: vi.fn(), editComment: vi.fn(), likeComment: vi.fn(), muteAuthor: vi.fn(), endMute: vi.fn(),
}))

const MATCH = { id: 7, home_team: { id: 81, name: 'FC Barcelona', short_name: 'Barça' }, away_team: { id: 92, name: 'Real Sociedad' } }
const comment = (id, extra = {}) => ({
    id, parent_id: null, body: `Comment ${id}`, author_name: `Fan ${id}`, author_avatar: null, fan_team_id: null, like_count: 0, reply_count: 0,
    created_at: new Date().toISOString(), edited_at: null, is_mine: false, liked_by_me: false, ...extra,
})
const page = (extra = {}) => ({
    top: [], comments: [comment(3), comment(2, { is_mine: true }), comment(1, { reply_count: 1 })], total: 3, can_moderate: false, muted_until: null, ...extra,
})
const refusal = (status, detail) => new ApiError(detail, status, { detail })
const inHours = (n) => new Date(Date.now() + n * 3_600_000).toISOString()
const paused = (time) => `A moderator has paused your commenting. You can post again in about ${time}.`

const show = async () => {
    render(
        <AuthContextObject.Provider value={{ user: { id: 'me-1', fullName: 'Test Fan', avatarUrl: null } }}>
            <TopCommentsSlot />
            <MemoryRouter>
                <CommentsSection match={MATCH} />
            </MemoryRouter>
        </AuthContextObject.Provider>,
    )
    await waitFor(() => expect(section().querySelector('li')).toBeTruthy())
}
const section = () => screen.getByRole('region', { name: /^All fan comments/ })
const item = (text) => within(section()).getByText(text).closest('li')
const button = (name, where = section()) => within(where).getByRole('button', { name })
const box = () => screen.getByLabelText(/^Your opinion on this match/)
const post = () => button('Post comment')

beforeEach(() => {
    vi.resetAllMocks()
    confirm.mockReturnValue(true)
    fetchComments.mockResolvedValue(page())
    fetchReplies.mockResolvedValue({ replies: [comment(5, { parent_id: 1, body: 'Reply 5' })], total: 1 })
})
afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
})

describe('"Mute", for moderators', () => {
    beforeEach(() => fetchComments.mockResolvedValue(page({ can_moderate: true, top: [comment(3)] })))

    it('is on other people’s comments and replies, only where the server allows it', async () => {
        await show()
        await userEvent.click(button(/^View 1 reply/))
        await screen.findByText('Reply 5')
        const names = screen.getAllByRole('button', { name: /^Mute/ }).map((b) => b.getAttribute('aria-label'))
        expect(names).toEqual(['Mute Fan 3', 'Mute Fan 1', 'Mute Fan 5']) // not in the strip
    })

    it('isn’t there for others', async () => {
        fetchComments.mockResolvedValue(page({ top: [comment(3)] }))
        await show()
        expect(screen.queryByRole('button', { name: /^Mute/ })).toBeNull()
    })

    it.each([['1 hour', 1], ['24 hours', 24], ['7 days', 168]])('for %s, after asking; then it is "Unmute"', async (label, hours) => {
        const made = { id: 40, muted_until: inHours(hours) }
        muteAuthor.mockResolvedValue(made)
        confirm.mockReturnValueOnce(false)
        await show()
        fetchComments.mockResolvedValue(page({ can_moderate: true, comments: [comment(3, { author_mute: made }), comment(1)] }))
        const row = item('Comment 3')
        expect(button('Mute Fan 3', row).className).toContain('text-fi-loss!')
        await userEvent.click(button('Mute Fan 3', row))
        const choices = within(row).getByRole('group', { name: 'Mute Fan 3 for' })
        expect(within(choices).getAllByRole('button').map((b) => b.textContent)).toEqual(['1 hour', '24 hours', '7 days'])
        await userEvent.click(button(label, row))
        expect(confirm).toHaveBeenCalledWith(`Mute Fan 3 for ${label}? They can’t post or edit comments until then.`)
        expect(asked.at(-1)).toMatchObject({ action: 'Mute', danger: true })
        expect(muteAuthor).not.toHaveBeenCalled()
        await userEvent.click(button(label, row))
        expect(muteAuthor.mock.calls).toEqual([[3, hours]])
        expect(within(section()).getByRole('status').textContent).toBe(`Fan 3 is muted for ${label}.`)
        const unmute = button('Unmute Fan 3', row)
        expect(unmute.className).toContain('text-fi-win!')
        expect(document.activeElement).toBe(unmute)
        expect(within(row).queryByRole('group')).toBeNull()
        expect(within(row).queryByRole('button', { name: /^Mute|^Change/ })).toBeNull()
        expect(within(row).getByText('Comment 3')).toBeTruthy() // the comment stays
    })

    describe('someone with several comments and replies', () => {
        const mutedList = (mute) =>
            fetchComments.mockResolvedValue(
                page({
                    can_moderate: true,
                    comments: [comment(4, { author_name: 'Sam', author_mute: mute }), comment(3, { author_name: 'Sam', author_mute: null }), comment(1, { author_name: 'Sam', author_mute: mute, reply_count: 1 })],
                }),
            )
        const mutedReply = (mute) => fetchReplies.mockResolvedValue({ replies: [comment(5, { parent_id: 1, author_name: 'Sam', author_mute: mute, body: 'Reply 5' })], total: 1 })
        const words = () => ['Comment 4', 'Comment 3', 'Comment 1', 'Reply 5'].map((text) => within(item(text)).getAllByRole('button', { name: /mute Sam$/i })[0].textContent)
        const start = async (mute) => {
            mutedList(mute)
            mutedReply(mute)
            await show()
            await userEvent.click(button(/^View 1 reply/))
            await screen.findByText('Reply 5')
        }
        const made = { id: 40, muted_until: inHours(1) }

        // Comment 3 is by someone else with the same name: only the server can tell.
        it('muting changes all of them, also in an open thread, and nobody else’s', async () => {
            await start(null)
            expect(words()).toEqual(['Mute', 'Mute', 'Mute', 'Mute'])
            muteAuthor.mockResolvedValue(made)
            mutedList(made)
            mutedReply(made)
            await userEvent.click(button('Mute Sam', item('Comment 4')))
            await userEvent.click(button('1 hour'))
            await waitFor(() => expect(words()).toEqual(['Unmute', 'Mute', 'Unmute', 'Unmute']))
            expect(muteAuthor.mock.calls).toEqual([[4, 1]])
        })

        it('"Unmute" takes one click, without a question, and changes all of them', async () => {
            await start(made)
            expect(words()).toEqual(['Unmute', 'Mute', 'Unmute', 'Unmute'])
            endMute.mockResolvedValue(null)
            mutedList(null)
            mutedReply(null)
            await userEvent.click(button('Unmute Sam', item('Reply 5')))
            await waitFor(() => expect(words()).toEqual(['Mute', 'Mute', 'Mute', 'Mute']))
            expect(endMute.mock.calls).toEqual([[40]])
            expect(confirm).not.toHaveBeenCalled()
            expect(within(section()).getByRole('status').textContent).toBe('Sam can comment again.')
        })
    })

    it('"Unmute" shows at once, before the list has loaded again, also when the mute was over already', async () => {
        fetchComments.mockResolvedValueOnce(page({ can_moderate: true, comments: [comment(3, { author_mute: { id: 40, muted_until: inHours(1) } })] }))
        await show()
        fetchComments.mockReturnValue(new Promise(() => {}))
        endMute.mockRejectedValue(refusal(404, 'That mute is already over.'))
        await userEvent.click(button('Unmute Fan 3'))
        expect(document.activeElement).toBe(button('Mute Fan 3'))
        expect(screen.queryByRole('alert')).toBeNull()
    })

    it('a failed "Unmute" says why and stays', async () => {
        fetchComments.mockResolvedValue(page({ can_moderate: true, comments: [comment(3, { author_mute: { id: 40, muted_until: inHours(1) } })] }))
        endMute.mockRejectedValue(refusal(503, 'Comments are unavailable.'))
        await show()
        await userEvent.click(button('Unmute Fan 3'))
        expect(within(item('Comment 3')).getByRole('alert').textContent).toBe('Comments are unavailable.')
        expect(button('Unmute Fan 3')).toBeTruthy()
        expect(fetchComments).toHaveBeenCalledTimes(1)
    })

    it('is back when the mute ends by itself', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        fetchComments.mockResolvedValue(page({ can_moderate: true, comments: [comment(3, { author_mute: { id: 40, muted_until: inHours(0.02) } })] }))
        await show()
        expect(button('Unmute Fan 3')).toBeTruthy()
        await act(async () => vi.advanceTimersByTime(120_000))
        expect(button('Mute Fan 3')).toBeTruthy()
    })

    it('the button closes the choice again', async () => {
        await show()
        const mute = button('Mute Fan 1')
        await userEvent.click(mute)
        expect(mute.getAttribute('aria-expanded')).toBe('true')
        await userEvent.click(mute)
        expect(mute.getAttribute('aria-expanded')).toBe('false')
        expect(screen.queryByRole('group')).toBeNull()
    })

    it('says why the server refused, once, and can’t be sent twice meanwhile', async () => {
        let refuse
        muteAuthor.mockReturnValue(new Promise((_, reject) => (refuse = reject)))
        await show()
        await userEvent.click(button('Mute Fan 1'))
        await userEvent.click(button('1 hour'))
        await userEvent.click(button('Muting Fan 1'))
        expect(screen.queryByRole('group')).toBeNull()
        const why = 'This person is an admin or a moderator, so they can’t be muted.'
        await act(async () => refuse(refusal(409, why)))
        expect(within(item('Comment 1')).getByRole('alert').textContent).toBe(why)
        expect(muteAuthor).toHaveBeenCalledTimes(1)
        await userEvent.click(button('Mute Fan 1'))
        expect(screen.queryByRole('alert')).toBeNull()
    })
})

describe('someone muted', () => {
    it('sees it under the composer, reply box and editor, and can’t send any', async () => {
        fetchComments.mockResolvedValue(page({ muted_until: inHours(3) }))
        await show()
        expect(within(section()).getByText(paused('3 hours'))).toBeTruthy()
        expect(document.getElementById(box().getAttribute('aria-describedby').split(' ')[1]).textContent).toBe(paused('3 hours'))
        expect([box().readOnly, post().disabled, box().getAttribute('aria-invalid')]).toEqual([true, true, 'false'])
        await userEvent.click(button('Reply to comment by Fan 3'))
        await userEvent.click(button('Edit your comment'))
        expect(within(section()).getAllByText(paused('3 hours'))).toHaveLength(3)
        expect(screen.getByLabelText('Your reply to Fan 3').readOnly && screen.getByLabelText('Edit your comment').readOnly).toBe(true)
        expect(button('Post reply').disabled && button('Save').disabled).toBe(true)
        expect(screen.queryByRole('alert')).toBeNull()
    })

    it('can still like', async () => {
        fetchComments.mockResolvedValue(page({ muted_until: inHours(3) }))
        likeComment.mockResolvedValue({ id: 3, like_count: 1, liked_by_me: true })
        await show()
        await userEvent.click(button('0 likes. Like comment by Fan 3'))
        expect(likeComment).toHaveBeenCalledWith(3)
        expect(button('Report comment by Fan 3').disabled).toBe(false)
    })

    it('others see nothing about it', async () => {
        await show()
        expect(within(section()).queryByText(/paused/)).toBeNull()
        await userEvent.type(box(), 'Hi')
        expect(post().disabled).toBe(false)
    })

    it('muted while writing: the refusal shows, the text stays, and both are right again when it ends', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        postComment.mockRejectedValue(refusal(403, paused('1 hour')))
        await show()
        fetchComments.mockResolvedValue(page({ muted_until: inHours(1) }))
        await userEvent.type(box(), 'My draft')
        await userEvent.click(post())
        await waitFor(() => expect(box().readOnly).toBe(true))
        expect(within(section()).getAllByText(paused('1 hour'))).toHaveLength(1)
        expect(box().value).toBe('My draft')
        expect(postComment).toHaveBeenCalledTimes(1)
        await act(async () => vi.advanceTimersByTime(3_700_000))
        expect(within(section()).queryByText(/paused/)).toBeNull()
        expect([box().value, post().disabled]).toEqual(['My draft', false])
    })

    it.each([
        ['reply', postComment, 'Reply to comment by Fan 3', 'Your reply to Fan 3', 'Post reply'],
        ['edit', editComment, 'Edit your comment', 'Edit your comment', 'Save'],
    ])('a refused %s also brings it to the composer', async (_, call, open, label, submit) => {
        call.mockRejectedValue(refusal(403, paused('1 hour')))
        await show()
        fetchComments.mockResolvedValue(page({ muted_until: inHours(1) }))
        await userEvent.click(button(open))
        await userEvent.type(screen.getByLabelText(label), 'More')
        await userEvent.click(button(submit))
        await waitFor(() => expect(box().readOnly).toBe(true))
    })

    it('another refusal doesn’t load the list again', async () => {
        postComment.mockRejectedValue(refusal(422, 'Not allowed.'))
        await show()
        await userEvent.type(box(), 'Hi')
        await userEvent.click(post())
        expect(await within(section()).findByRole('alert')).toBeTruthy()
        expect(fetchComments).toHaveBeenCalledTimes(1)
    })

    it('can write again when the mute ends, without a reload', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        fetchComments.mockResolvedValue(page({ muted_until: new Date(Date.now() + 90_000).toISOString() }))
        await show()
        expect(within(section()).getByText(paused('2 minutes'))).toBeTruthy()
        await act(async () => vi.advanceTimersByTime(60_000))
        expect(within(section()).getByText(paused('1 minute'))).toBeTruthy()
        await act(async () => vi.advanceTimersByTime(60_000))
        expect(within(section()).queryByText(/paused/)).toBeNull()
        expect(box().readOnly).toBe(false)
        expect(fetchComments).toHaveBeenCalledTimes(1)
    })
})
