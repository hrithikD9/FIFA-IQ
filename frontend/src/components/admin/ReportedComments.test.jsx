// @vitest-environment jsdom
import React from 'react'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../services/api'
import { clearCommentReports, endMute, hideProfile, muteAuthor, removeComment, showProfile } from '../../services/commentsApi'
import { localDateTime } from '../../utils/time'
import ReportedComments from './ReportedComments'
import { asked, confirm, render } from '../../test/confirm'

vi.mock('../../services/commentsApi', () => ({
    clearCommentReports: vi.fn(), endMute: vi.fn(), hideProfile: vi.fn(), muteAuthor: vi.fn(), removeComment: vi.fn(), showProfile: vi.fn(),
}))

const FIRST = '2026-12-24T09:00:00Z'
const LAST = '2026-12-24T11:30:00Z'
const comment = (id, extra = {}) => ({
    id, external_match_id: 7, match: { home: 'Barça', away: 'Real Sociedad' }, body: `Comment ${id}`, author_name: `Fan ${id}`,
    reports: 1, hidden: false, first_reported_at: FIRST, last_reported_at: LAST, ...extra,
})
const query = (comments, extra = {}) => ({ data: { comments }, error: null, loading: false, reload: vi.fn(), ...extra })
const page = (q, handlers) => (
    <MemoryRouter>
        <ReportedComments query={q} {...handlers} />
    </MemoryRouter>
)
const panel = () => screen.getByRole('region', { name: 'Reported comments' })
const rows = () => within(panel()).queryAllByRole('listitem')
const button = (row, name) => within(row).getByRole('button', { name })
const KEEP = /^Keep and clear reports: comment by /
const REMOVE = /^Remove comment by /

beforeEach(() => {
    vi.resetAllMocks()
    confirm.mockReturnValue(true)
})
afterEach(() => vi.restoreAllMocks())

describe('Reported comments', () => {
    it('shows the text, author, match, reports and times, with a badge on the title', () => {
        render(page(query([comment(3, { hidden: true, reports: 3 }), comment(2, { reports: 2 }), comment(1, { body: 'খুব খারাপ', match: null })])))
        const [hidden, two, one] = rows()
        expect(within(hidden).getByText('Hidden (3 reports)')).toBeTruthy()
        expect(within(hidden).getByText('Comment 3')).toBeTruthy()
        expect(within(hidden).getByText('Fan 3')).toBeTruthy()
        expect(within(hidden).getByRole('link', { name: 'Barça vs Real Sociedad →' }).getAttribute('href')).toBe('/results/7#comment-3')
        expect(hidden.textContent).toContain(`First reported ${localDateTime(FIRST)} · Last reported ${localDateTime(LAST)}`)
        expect(within(two).getByText('2 reports')).toBeTruthy()
        expect(within(two).queryByText(/Hidden/)).toBeNull()
        expect(within(one).getByText('1 report')).toBeTruthy()
        expect(within(one).getByText('খুব খারাপ').lang).toBe('bn')
        expect(within(one).getByRole('link', { name: 'Match 7 →' })).toBeTruthy()
        expect(within(panel()).getByText('to review').parentElement.textContent).toBe('3 to review')
    })

    it('marks a reply and links to it and to its comment', async () => {
        removeComment.mockResolvedValue(null)
        render(page(query([comment(8, { parent_id: 5 }), comment(5, { parent_id: null, reply_count: 2 })])))
        const [reply, parent] = rows()
        expect(within(reply).getByText('Reply')).toBeTruthy()
        expect(within(reply).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
            ['Barça vs Real Sociedad →', '/results/7#comment-5-reply-8'],
            ['Comment it replies to →', '/results/7#comment-5'],
        ])
        expect(within(parent).queryByText('Reply')).toBeNull()
        expect(within(parent).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/results/7#comment-5'])
        await userEvent.click(button(parent, REMOVE))
        expect(confirm).toHaveBeenLastCalledWith('Remove this comment and its 2 replies for everyone? This can’t be undone.')
        await userEvent.click(button(rows()[0], 'Remove reply by Fan 8'))
        expect(confirm).toHaveBeenLastCalledWith('Remove this reply for everyone? This can’t be undone.')
        expect(removeComment.mock.calls).toEqual([[5], [8]])
        await waitFor(() => expect(within(panel()).getByRole('status').textContent).toBe('Reply removed.'))
    })

    it('says when there are none, without a badge', () => {
        render(page(query([])))
        expect(within(panel()).getByText('No reported comments.')).toBeTruthy()
        expect(within(panel()).queryByText('to review')).toBeNull()
    })

    it('removes a comment after asking, and moves focus into the panel', async () => {
        removeComment.mockResolvedValue(null)
        render(page(query([comment(2), comment(1)])))
        await userEvent.click(button(rows()[0], REMOVE))
        expect(confirm).toHaveBeenCalledWith('Remove this comment for everyone? This can’t be undone.')
        expect(removeComment).toHaveBeenCalledWith(2)
        await waitFor(() => expect(rows()).toHaveLength(1))
        expect(within(rows()[0]).getByText('Comment 1')).toBeTruthy()
        expect(within(panel()).getByText('to review').parentElement.textContent).toBe('1 to review')
        expect(within(panel()).getByRole('status').textContent).toBe('Comment removed.')
        expect(document.activeElement).not.toBe(document.body)
        expect(panel().contains(document.activeElement)).toBe(true)
        expect(clearCommentReports).not.toHaveBeenCalled()
    })

    it('does nothing when the question is answered with no', async () => {
        confirm.mockReturnValue(false)
        render(page(query([comment(2)])))
        await userEvent.click(button(rows()[0], REMOVE))
        expect(removeComment).not.toHaveBeenCalled()
        expect(rows()).toHaveLength(1)
        expect(button(rows()[0], REMOVE).disabled).toBe(false)
    })

    it('keeps a comment and clears its reports, without asking', async () => {
        clearCommentReports.mockResolvedValue(null)
        render(page(query([comment(2)])))
        await userEvent.click(button(rows()[0], KEEP))
        expect(clearCommentReports).toHaveBeenCalledWith(2)
        expect(confirm).not.toHaveBeenCalled()
        expect(await within(panel()).findByText('No reported comments.')).toBeTruthy()
        expect(removeComment).not.toHaveBeenCalled()
    })

    it('keeps the row and says why when it fails; the buttons wait meanwhile', async () => {
        let refuse
        clearCommentReports.mockReturnValue(new Promise((_, reject) => (refuse = reject)))
        render(page(query([comment(2)])))
        await userEvent.click(button(rows()[0], KEEP))
        expect(button(rows()[0], KEEP).disabled && button(rows()[0], REMOVE).disabled).toBe(true)
        const link = within(rows()[0]).getByRole('link')
        link.focus()
        link.blur() // focus is nowhere, as in a browser when a button is disabled
        refuse(new ApiError('Busy', 503, { detail: 'Comments are unavailable.' }))
        expect((await within(rows()[0]).findByRole('alert')).textContent).toBe('Comments are unavailable.')
        expect(button(rows()[0], KEEP).disabled).toBe(false)
        await waitFor(() => expect(document.activeElement).toBe(button(rows()[0], KEEP)))
    })

    it('drops a comment that somebody else removed already', async () => {
        removeComment.mockRejectedValue(new ApiError('Gone', 404, { detail: 'That comment is no longer there.' }))
        render(page(query([comment(2)])))
        await userEvent.click(button(rows()[0], REMOVE))
        expect(await within(panel()).findByText('No reported comments.')).toBeTruthy()
    })

    it('shows a kept comment again when it is reported again', async () => {
        clearCommentReports.mockResolvedValue(null)
        const view = render(page(query([comment(2)])))
        await userEvent.click(button(rows()[0], KEEP))
        await waitFor(() => expect(rows()).toHaveLength(0))
        view.rerender(page(query([comment(2)]))) // "Refresh"
        expect(rows()).toHaveLength(1)
    })

    const inHours = (n) => new Date(Date.now() + n * 3_600_000).toISOString()

    it('mutes the author, says how long still, and the comment stays to be decided on', async () => {
        muteAuthor.mockResolvedValue({ id: 40, muted_until: inHours(168) })
        const [onMuteChanged, onHandled] = [vi.fn(), vi.fn()]
        render(page(query([comment(2), comment(1, { is_mine: true })]), { onMuteChanged, onHandled }))
        expect(within(rows()[1]).queryByRole('button', { name: /mute/i })).toBeNull() // your own
        expect(within(panel()).queryByText(/^Muted/)).toBeNull()
        await userEvent.click(button(rows()[0], 'Mute Fan 2'))
        await userEvent.click(button(rows()[0], '7 days'))
        expect(muteAuthor.mock.calls).toEqual([[2, 168]])
        await waitFor(() => expect(within(panel()).getByRole('status').textContent).toBe('Fan 2 is muted for 7 days.'))
        expect(within(rows()[0]).getByText('Muted · 7 days left')).toBeTruthy()
        expect(document.activeElement).toBe(button(rows()[0], 'Unmute Fan 2'))
        expect([rows().length, onMuteChanged.mock.calls.length, onHandled.mock.calls.length]).toEqual([2, 1, 0])
    })

    it('unmutes someone muted with one click, until newer data says otherwise', async () => {
        endMute.mockResolvedValue(null)
        const onMuteChanged = vi.fn()
        const muted = () => query([comment(2, { author_mute: { id: 40, muted_until: inHours(3) } }), comment(1, { author_mute: null })])
        const view = render(page(muted(), { onMuteChanged }))
        expect(within(rows()[0]).getByText('Muted · 3 hours left')).toBeTruthy()
        expect(within(rows()[0]).queryByRole('button', { name: /^Mute|^Change/ })).toBeNull()
        expect(button(rows()[1], 'Mute Fan 1')).toBeTruthy()
        await userEvent.click(button(rows()[0], 'Unmute Fan 2'))
        expect(endMute.mock.calls).toEqual([[40]])
        expect(confirm).not.toHaveBeenCalled()
        expect(button(rows()[0], 'Mute Fan 2')).toBeTruthy()
        expect([within(panel()).queryByText(/^Muted/), onMuteChanged.mock.calls.length]).toEqual([null, 1])
        view.rerender(page(muted()))
        expect(button(rows()[0], 'Unmute Fan 2')).toBeTruthy()
    })

    it('hides the author’s profile after asking, and the comment stays to be decided on', async () => {
        hideProfile.mockResolvedValue(null)
        confirm.mockReturnValueOnce(false)
        const [onProfileChanged, onMuteChanged, onHandled] = [vi.fn(), vi.fn(), vi.fn()]
        const author = { author_public_id: 'p2', author_hidden: false }
        render(page(query([comment(2, author), comment(1, { ...author, is_mine: true }), comment(3)]), { onProfileChanged, onMuteChanged, onHandled }))
        for (const row of [rows()[1], rows()[2]]) expect(within(row).queryByRole('button', { name: /profile/ })).toBeNull() // your own, or nobody to hide
        await userEvent.click(button(rows()[0], 'Hide Fan 2’s profile'))
        expect(confirm).toHaveBeenCalledWith(
            'Hide Fan 2’s profile? Others then see a neutral name and no photo on all their comments and on the leaderboard, until a moderator shows it again.',
        )
        expect(asked.at(-1)).toMatchObject({ action: 'Hide profile', danger: true })
        expect(hideProfile).not.toHaveBeenCalled()
        await userEvent.click(button(rows()[0], 'Hide Fan 2’s profile'))
        expect(hideProfile.mock.calls).toEqual([['p2']])
        await waitFor(() => expect(within(panel()).getByRole('status').textContent).toBe('Fan 2’s profile is hidden.'))
        expect(within(rows()[0]).getByText('Profile hidden')).toBeTruthy()
        expect(document.activeElement).toBe(button(rows()[0], 'Show Fan 2’s profile again'))
        expect([rows().length, ...[onProfileChanged, onMuteChanged, onHandled].map((f) => f.mock.calls.length)]).toEqual([3, 1, 0, 0])
    })

    it('shows a hidden profile again with one click, also after muting the person', async () => {
        showProfile.mockResolvedValue(null)
        muteAuthor.mockResolvedValue({ id: 40, muted_until: inHours(1) })
        const hidden = () => query([comment(2, { author_public_id: 'p2', author_hidden: true })])
        const view = render(page(hidden()))
        await userEvent.click(button(rows()[0], 'Mute Fan 2'))
        await userEvent.click(button(rows()[0], '1 hour'))
        expect(await within(rows()[0]).findByText('Muted · 1 hour left')).toBeTruthy()
        confirm.mockClear()
        await userEvent.click(button(rows()[0], 'Show Fan 2’s profile again'))
        expect(showProfile.mock.calls).toEqual([['p2']])
        expect(confirm).not.toHaveBeenCalled()
        expect(within(rows()[0]).queryByText('Profile hidden')).toBeNull()
        expect(within(rows()[0]).getByText('Muted · 1 hour left')).toBeTruthy() // both changes are kept
        view.rerender(page(hidden())) // newer data wins
        expect(within(rows()[0]).getByText('Profile hidden')).toBeTruthy()
    })

    it('says why a profile can’t be hidden', async () => {
        hideProfile.mockRejectedValue(new ApiError('No', 409, { detail: 'This person is an admin.' }))
        const onProfileChanged = vi.fn()
        render(page(query([comment(2, { author_public_id: 'p2', author_hidden: false })]), { onProfileChanged }))
        await userEvent.click(button(rows()[0], 'Hide Fan 2’s profile'))
        expect((await within(rows()[0]).findByRole('alert')).textContent).toBe('This person is an admin.')
        expect(button(rows()[0], 'Hide Fan 2’s profile').textContent).toBe('Hide profile')
        expect(onProfileChanged).not.toHaveBeenCalled()
    })

    it('loads again after a decision if rows arrived meanwhile that may still have the comment', async () => {
        let done
        removeComment.mockReturnValue(new Promise((resolve) => (done = resolve)))
        const view = render(page(query([comment(2)])))
        await userEvent.click(button(rows()[0], REMOVE))
        const newer = query([comment(2)])
        view.rerender(page(newer))
        await act(async () => done(null))
        expect(newer.reload).toHaveBeenCalledTimes(1)
    })

    it('loads, and offers another try when loading failed', async () => {
        const view = render(page(query(null, { data: null, loading: true })))
        expect(within(panel()).getByText('Loading reported comments…')).toBeTruthy()
        const failed = query(null, { data: null, error: new Error('Comments are unavailable.') })
        view.rerender(page(failed))
        expect(within(panel()).getByText("Couldn't load reported comments")).toBeTruthy()
        await userEvent.click(within(panel()).getByRole('button', { name: /Try again/ }))
        expect(failed.reload).toHaveBeenCalled()
    })
})
