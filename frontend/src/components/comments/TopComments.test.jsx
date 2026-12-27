// @vitest-environment jsdom
import React from 'react'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContextObject } from '../../context/useAuth'
import Scorecard from '../../pages/Scorecard'
import { ApiError } from '../../services/api'
import { deleteComment, fetchComments, likeComment, postComment, removeComment, reportComment, unlikeComment } from '../../services/commentsApi'
import { ToastProvider } from '../ToastContext'
import { asked, confirm, render } from '../../test/confirm'

// Likes, reports, admin Remove and the "Top fan comments" strip, on the real scorecard page.

vi.mock('../../services/commentsApi', () => ({
    fetchComments: vi.fn(), postComment: vi.fn(), editComment: vi.fn(), deleteComment: vi.fn(),
    likeComment: vi.fn(), unlikeComment: vi.fn(), reportComment: vi.fn(), removeComment: vi.fn(),
}))
vi.mock('../../services/footballApi', () => ({
    fetchMatch: vi.fn(async () => ({ match: MATCH, head_to_head: null, meta: {} })),
    fetchMatchDetails: vi.fn(),
    fetchPlayerPhotos: vi.fn(),
}))
vi.mock('../tour/PageTour', () => ({ default: () => null }))

const MATCH = {
    id: 7,
    status: 'scheduled',
    utc_date: '2026-12-30T20:00:00Z',
    competition: { code: 'PD', name: 'Primera Division' },
    is_international: false,
    home_team: { id: 81, name: 'FC Barcelona', short_name: 'Barça' },
    away_team: { id: 92, name: 'Real Sociedad de Fútbol', short_name: 'Real Sociedad' },
    score: { home: null, away: null },
}
const USER = { id: 'abcd-1', email: 'secret@x.io', fullName: 'Dipto Dev Nath', avatarUrl: null, user_metadata: {} }

const comment = (id, extra = {}) => ({
    id, body: `Comment ${id}`, author_name: `Fan ${id}`, author_avatar: null, fan_team_id: null, like_count: 0,
    created_at: new Date(Date.now() - 120_000).toISOString(), edited_at: null, is_mine: false, liked_by_me: false, ...extra,
})
const byLikes = (a, b) => b.like_count - a.like_count || b.id - a.id
/** What the server answers; `loaded` is how many of the list it returns. */
const answer = (all, loaded = all.length) => ({ top: [...all].sort(byLikes).slice(0, 2), comments: all.slice(0, loaded), total: all.length })
/** The same for someone who may remove other people's comments. */
const moderated = (...args) => ({ ...answer(...args), can_moderate: true })
const refusal = (status, detail) => new ApiError(detail, status, { detail })
const later = () => {
    let settle
    const promise = new Promise((resolve, reject) => (settle = { resolve, reject }))
    return { promise, resolve: (v) => act(async () => settle.resolve(v)), reject: (e) => act(async () => settle.reject(e)) }
}

const page = (user) => (
    <ToastProvider>
        <AuthContextObject.Provider value={{ user }}>
            <MemoryRouter initialEntries={['/results/7']}>
                <Routes>
                    <Route path="/results/:matchId" element={<Scorecard />} />
                </Routes>
            </MemoryRouter>
        </AuthContextObject.Provider>
    </ToastProvider>
)
const show = async (user = USER) => {
    render(page(user))
    await waitFor(() => expect(list().querySelector('[data-loading]')).toBeNull())
}
const list = () => screen.getByRole('region', { name: /^All fan comments/ })
const strip = () => screen.queryByRole('region', { name: 'Top fan comments' })
const cards = () => within(strip()).getAllByRole('listitem')
const texts = () => cards().map((li) => li.querySelector('p').textContent)
const row = (text, where = list()) => within(where).getByText(text).closest('li')
const like = (el) => within(el).getByRole('button', { name: /likes?\. Like/ })
const button = (el, name) => within(el).getByRole('button', { name })

let scrolled
beforeEach(() => {
    vi.resetAllMocks()
    scrolled = []
    Element.prototype.scrollIntoView = function (options) {
        scrolled.push([this, options])
    }
})
afterEach(() => {
    delete Element.prototype.scrollIntoView
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

/** The buttons on a comment, without its name and photo, which open the fan card. */
const words = (text, where) =>
    within(row(text, where)).getAllByRole('button').filter((b) => b.getAttribute('aria-haspopup') !== 'dialog').map((b) => b.textContent)

describe('the "Top fan comments" strip', () => {
    it('shows the two most liked between the score card and the two columns', async () => {
        fetchComments.mockResolvedValue(
            answer([
                comment(4),
                comment(3, { like_count: 8, body: 'নমুনা মন্তব্য' }),
                comment(2, { like_count: 1 }),
                comment(1, { like_count: 12, fan_team_id: 81, author_avatar: 'https://p/a.png' }),
            ]),
        )
        await show()
        expect(within(strip()).getByRole('heading', { level: 2, name: 'Top fan comments' })).toBeTruthy()
        expect(within(strip()).getByText('Fan comments')).toBeTruthy()
        expect(texts()).toEqual(['Comment 1', 'নমুনা মন্তব্য'])
        const [first, second] = cards()
        expect(within(first).getByText('Fan 1')).toBeTruthy()
        expect(within(first).getByText('Barça fan')).toBeTruthy()
        expect(first.querySelector('img').getAttribute('src')).toBe('https://p/a.png')
        expect(like(first).textContent).toBe('12 likes')
        expect(second.querySelector('p').lang).toBe('bn')
        const slot = strip().parentElement
        expect(slot.previousElementSibling.textContent).toContain('FC Barcelona')
        expect(slot.nextElementSibling.className).toContain('grid')
        expect(slot.nextElementSibling.nextElementSibling).toBe(list())
    })

    it('has only the Like button on its comments, also for moderators; the full list has the others', async () => {
        fetchComments.mockResolvedValue(moderated([comment(2, { like_count: 1 }), comment(1, { is_mine: true })]))
        await show()
        expect(words('Comment 2', strip())).toEqual(['1 like'])
        expect(words('Comment 1', strip())).toEqual(['0 likes'])
        expect(words('Comment 2', list())).toEqual(['1', 'Reply', 'Report', 'Remove', 'Mute'])
        expect(words('Comment 1', list())).toEqual(['0', 'Reply', 'Edit', 'Delete'])
    })

    it('is not there without comments, and appears with the first one', async () => {
        fetchComments.mockResolvedValue(answer([]))
        postComment.mockResolvedValue(comment(1, { body: 'First!', is_mine: true }))
        await show()
        expect(strip()).toBeNull()
        await userEvent.type(screen.getByLabelText(/Your opinion/), 'First!')
        await userEvent.click(screen.getByRole('button', { name: 'Post comment' }))
        await waitFor(() => expect(texts()).toEqual(['First!']))
    })

    it('"Write a comment" goes to the text box and "See all" to the full list', async () => {
        fetchComments.mockResolvedValue(answer([comment(3), comment(2), comment(1)]))
        await show()
        await userEvent.click(button(strip(), 'Write a comment'))
        const box = screen.getByLabelText(/Your opinion/)
        expect(document.activeElement).toBe(box)
        expect(scrolled.at(-1)).toEqual([box, { behavior: 'smooth', block: 'center' }])
        const all = button(strip(), 'See all (3) fan comments')
        expect(all.textContent).toBe('See all (3)')
        await userEvent.click(all)
        const heading = within(list()).getByRole('heading', { name: 'All fan comments · 3' })
        expect(document.activeElement).toBe(heading)
        expect(scrolled.at(-1)).toEqual([heading, { behavior: 'smooth', block: 'start' }])
    })

    it('doesn’t animate the scrolling for people who prefer less motion', async () => {
        vi.stubGlobal('matchMedia', (query) => ({ matches: query.includes('reduce'), addEventListener() {}, removeEventListener() {} }))
        fetchComments.mockResolvedValue(answer([comment(1)]))
        await show()
        await userEvent.click(button(strip(), 'Write a comment'))
        expect(scrolled.at(-1)[1].behavior).toBe('auto')
    })
})

describe('the space for the strip', () => {
    const memory = () => {
        const data = new Map()
        return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)) }
    }
    const held = () => document.querySelector('#top-comments > [data-lazy]')
    const open = async (reply) => {
        fetchComments.mockReturnValue(reply.promise)
        const view = render(page(USER))
        await screen.findByRole('region', { name: /^All fan comments/ })
        return view
    }

    beforeEach(() => {
        Object.defineProperty(window, 'localStorage', { value: memory(), configurable: true })
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(272)
    })

    it('is held while loading, once the match had comments, and given up when they are gone', async () => {
        const first = later()
        let view = await open(first)
        expect(document.getElementById('top-comments').childNodes).toHaveLength(0) // not known yet
        await first.resolve(answer([comment(1)]))
        expect(strip()).toBeTruthy()
        view.unmount()

        const second = later()
        view = await open(second)
        expect(held().style.height).toBe('272px')
        await second.resolve(answer([]))
        expect(document.getElementById('top-comments').childNodes).toHaveLength(0)
        view.unmount()

        await open(later())
        expect(held()).toBeNull()
    })

    it('is replaced by the strip, or given up when the comments can’t be loaded', async () => {
        window.localStorage.setItem('fi-top-comments', '[[7,300]]')
        const first = later()
        const view = await open(first)
        expect(held().style.height).toBe('300px')
        await first.resolve(answer([comment(1)]))
        expect(held()).toBeNull()
        expect(strip()).toBeTruthy()
        view.unmount()

        const second = later()
        await open(second)
        expect(held()).toBeTruthy()
        await second.reject(new TypeError('Failed to fetch'))
        expect(held()).toBeNull()
    })
})

describe('likes', () => {
    it('show at once in the strip and the list, then as the server counted them', async () => {
        fetchComments.mockResolvedValue(answer([comment(1, { like_count: 4 })]))
        const reply = later()
        likeComment.mockReturnValue(reply.promise)
        await show()
        expect(like(row('Comment 1')).getAttribute('aria-pressed')).toBe('false')
        await userEvent.click(like(row('Comment 1')))
        for (const where of [list(), strip()]) {
            const b = like(row('Comment 1', where))
            expect(b.getAttribute('aria-pressed')).toBe('true')
            expect(b.textContent).toMatch(/^5/)
            expect(b.querySelector('svg').getAttribute('class')).toContain('fill-current')
        }
        await reply.resolve({ id: 1, like_count: 9, liked_by_me: true }) // others liked it too
        expect(like(cards()[0]).textContent).toBe('9 likes')
        expect(like(row('Comment 1')).textContent).toBe('9')
        expect(likeComment.mock.calls).toEqual([[1]])
    })

    it('can be taken back', async () => {
        fetchComments.mockResolvedValue(answer([comment(1, { like_count: 1, liked_by_me: true })]))
        unlikeComment.mockResolvedValue({ id: 1, like_count: 0, liked_by_me: false })
        await show()
        await userEvent.click(like(cards()[0]))
        expect(unlikeComment).toHaveBeenCalledWith(1)
        expect(likeComment).not.toHaveBeenCalled()
        expect(like(cards()[0]).getAttribute('aria-pressed')).toBe('false')
        expect(like(cards()[0]).textContent).toBe('0 likes')
    })

    it('work in the strip for a comment too old to be in the loaded list', async () => {
        fetchComments.mockResolvedValue(answer([comment(3), comment(2), comment(1, { like_count: 6 })], 1))
        likeComment.mockResolvedValue({ id: 1, like_count: 7, liked_by_me: true })
        await show()
        await userEvent.click(like(cards()[0]))
        expect(like(cards()[0]).textContent).toBe('7 likes')
        expect(like(cards()[0]).getAttribute('aria-pressed')).toBe('true')
    })

    it.each([
        ['the like limit', refusal(429, 'Too many likes at once. Try again in a minute.'), 'Too many likes at once. Try again in a minute.'],
        ['no connection', new TypeError('Failed to fetch'), 'We couldn’t reach the server. Check your connection and try again.'],
    ])('are rolled back with the reason: %s', async (_, error, text) => {
        fetchComments.mockResolvedValue(answer([comment(1, { like_count: 4 })]))
        const reply = later()
        likeComment.mockReturnValueOnce(reply.promise)
        await show()
        await userEvent.click(like(row('Comment 1')))
        expect(like(row('Comment 1')).textContent).toBe('5')
        await reply.reject(error)
        for (const where of [list(), strip()]) {
            expect(like(row('Comment 1', where)).textContent).toMatch(/^4/)
            expect(like(row('Comment 1', where)).getAttribute('aria-pressed')).toBe('false')
        }
        expect(within(row('Comment 1')).getByRole('alert').textContent).toBe(text)
        // It can be tried again, and that clears the message.
        likeComment.mockResolvedValue({ id: 1, like_count: 5, liked_by_me: true })
        await userEvent.click(like(row('Comment 1')))
        expect(screen.queryByRole('alert')).toBeNull()
        expect(like(row('Comment 1')).textContent).toBe('5')
    })

    it('send one request, however often the button is pressed meanwhile', async () => {
        fetchComments.mockResolvedValue(answer([comment(1)]))
        const reply = later()
        likeComment.mockReturnValue(reply.promise)
        await show()
        await userEvent.dblClick(like(row('Comment 1')))
        await userEvent.click(like(cards()[0]))
        expect(like(row('Comment 1')).textContent).toBe('1')
        await reply.resolve({ id: 1, like_count: 1, liked_by_me: true })
        expect(likeComment).toHaveBeenCalledTimes(1)
        expect(unlikeComment).not.toHaveBeenCalled()
    })

    it('are off on your own comments, with the reason for keyboard and screen reader users too', async () => {
        fetchComments.mockResolvedValue(answer([comment(1, { is_mine: true, like_count: 3 })]))
        await show()
        for (const where of [list(), strip()]) {
            const b = like(row('Comment 1', where))
            expect(b.getAttribute('aria-disabled')).toBe('true')
            expect(document.getElementById(b.getAttribute('aria-describedby')).textContent).toBe("You can't like your own comment.")
            await userEvent.click(b)
            expect(document.activeElement).toBe(b) // so the tooltip shows
        }
        expect(likeComment).not.toHaveBeenCalled()
        expect(like(cards()[0]).textContent).toBe('3 likes')
    })

    it('move a comment into the strip only once the server has counted them', async () => {
        fetchComments.mockResolvedValue(answer([comment(3, { like_count: 1 }), comment(2, { like_count: 1 }), comment(1, { like_count: 1 })]))
        const reply = later()
        likeComment.mockReturnValue(reply.promise)
        await show()
        await userEvent.click(like(row('Comment 1')))
        expect(texts()).toEqual(['Comment 3', 'Comment 2'])
        await reply.resolve({ id: 1, like_count: 2, liked_by_me: true })
        expect(texts()).toEqual(['Comment 1', 'Comment 3'])
    })

    it('keep the reason visible when taking one back in the strip fails', async () => {
        fetchComments.mockResolvedValue(answer([comment(3, { like_count: 1 }), comment(2, { like_count: 1 }), comment(1, { like_count: 2, liked_by_me: true })]))
        unlikeComment.mockRejectedValue(new TypeError('Failed to fetch'))
        await show()
        await userEvent.click(like(cards()[0]))
        expect(within(cards()[0]).getByRole('alert')).toBeTruthy()
        expect(texts()).toEqual(['Comment 1', 'Comment 3'])
    })

    it('don’t lose keyboard focus when the comment leaves the strip', async () => {
        fetchComments.mockResolvedValue(answer([comment(3, { like_count: 1 }), comment(2, { like_count: 1 }), comment(1, { like_count: 2, liked_by_me: true })]))
        unlikeComment.mockResolvedValue({ id: 1, like_count: 1, liked_by_me: false })
        await show()
        like(cards()[0]).focus()
        await userEvent.keyboard('{Enter}')
        await waitFor(() => expect(texts()).toEqual(['Comment 3', 'Comment 2']))
        expect(document.activeElement).toBe(within(strip()).getByRole('heading', { name: 'Top fan comments' }))
    })

    it('survive a list that was loading meanwhile', async () => {
        fetchComments.mockResolvedValueOnce(answer([comment(1)]))
        await show()
        const old = later()
        fetchComments.mockReturnValueOnce(old.promise).mockResolvedValue(answer([comment(1, { like_count: 1, liked_by_me: true })]))
        likeComment.mockResolvedValue({ id: 1, like_count: 1, liked_by_me: true })
        await userEvent.click(screen.getByRole('radio', { name: 'Most liked' }))
        await userEvent.click(like(row('Comment 1')))
        await old.resolve(answer([comment(1)])) // asked before the like: out of date
        expect(like(row('Comment 1')).textContent).toBe('1')
        expect(like(row('Comment 1')).getAttribute('aria-pressed')).toBe('true')
    })
})

describe('reporting', () => {
    it('asks first, then shows "Reported" and is off', async () => {
        confirm.mockReturnValue(false)
        fetchComments.mockResolvedValue(answer([comment(1)]))
        reportComment.mockResolvedValue(null)
        await show()
        await userEvent.click(button(row('Comment 1'), 'Report comment by Fan 1'))
        expect(confirm).toHaveBeenCalledWith('Report this comment to the admins?')
        expect(asked.at(-1)).toMatchObject({ action: 'Report' })
        expect(asked.at(-1).danger).toBeFalsy()
        expect(reportComment).not.toHaveBeenCalled()
        confirm.mockReturnValue(true)
        await userEvent.click(button(row('Comment 1'), 'Report comment by Fan 1'))
        const b = button(row('Comment 1'), 'Reported comment by Fan 1')
        expect(b.textContent).toBe('Reported')
        expect(b.disabled).toBe(true)
        expect(reportComment.mock.calls).toEqual([[1]])
        expect(within(list()).getByRole('status').textContent).toBe('Comment reported.')
    })

    it('says why it failed and can be tried again', async () => {
        confirm.mockReturnValue(true)
        fetchComments.mockResolvedValue(answer([comment(1)]))
        reportComment.mockRejectedValue(refusal(429, 'Too many reports at once. Try again in a minute.'))
        await show()
        await userEvent.click(button(row('Comment 1'), 'Report comment by Fan 1'))
        expect(within(row('Comment 1')).getByRole('alert').textContent).toBe('Too many reports at once. Try again in a minute.')
        expect(button(row('Comment 1'), 'Report comment by Fan 1').disabled).toBe(false)
    })

    it('is only for other people’s comments, and Remove only where the server allows it', async () => {
        fetchComments.mockResolvedValue(answer([comment(2, { is_mine: true }), comment(1)]))
        await show({ ...USER, isAdmin: true }) // what the browser thinks doesn't count
        expect(within(row('Comment 2')).queryByRole('button', { name: /report/i })).toBeNull()
        expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull()
    })
})

describe('comments hidden by reports', () => {
    it('are marked in the list and the strip, only where the server says so', async () => {
        fetchComments.mockResolvedValue({
            top: [comment(3, { hidden_reports: 3 })],
            comments: [comment(3, { hidden_reports: 3 }), comment(2, { hidden_reports: null }), comment(1)],
            total: 3,
        })
        await show()
        expect(within(row('Comment 3')).getByText('Hidden (3 reports)')).toBeTruthy()
        expect(within(strip()).getAllByText(/^Hidden/)).toHaveLength(1)
        expect(within(list()).getAllByText(/^Hidden/)).toHaveLength(1)
    })
})

describe('Remove, for moderators', () => {
    const three = [comment(3, { like_count: 5 }), comment(2, { is_mine: true, like_count: 4 }), comment(1, { like_count: 3 })]

    it('is on other people’s comments, asks first and uses the admin endpoint', async () => {
        confirm.mockReturnValue(false)
        fetchComments.mockResolvedValue(moderated(three))
        removeComment.mockResolvedValue(null)
        await show()
        expect(within(list()).getAllByRole('button', { name: /^Remove comment by/ })).toHaveLength(2)
        // On a moderator's own comment: Delete, as for everyone.
        expect(words('Comment 2', list())).toEqual(['4', 'Reply', 'Edit', 'Delete'])
        await userEvent.click(button(row('Comment 3'), 'Remove comment by Fan 3'))
        expect(confirm).toHaveBeenCalledWith('Remove this comment for everyone? This can’t be undone.')
        expect(asked.at(-1)).toMatchObject({ action: 'Remove', danger: true })
        expect(removeComment).not.toHaveBeenCalled()
        confirm.mockReturnValue(true)
        await userEvent.click(button(row('Comment 3'), 'Remove comment by Fan 3'))
        await waitFor(() => expect(within(list()).queryByText('Comment 3')).toBeNull())
        expect(removeComment.mock.calls).toEqual([[3]])
        expect(deleteComment).not.toHaveBeenCalled()
        expect(texts()).toEqual(['Comment 2', 'Comment 1'])
        expect(document.activeElement).toBe(row('Comment 2'))
        expect(within(list()).getByRole('status').textContent).toBe('Comment removed.')
        expect(button(strip(), 'See all (2) fan comments')).toBeTruthy()
        expect(fetchComments).toHaveBeenCalledTimes(1) // everything was loaded already
    })

    it('of a comment in the strip asks the server for the next best', async () => {
        confirm.mockReturnValue(true)
        const all = [comment(9), ...three] // the next best isn't loaded
        fetchComments.mockResolvedValueOnce(moderated(all, 2)).mockResolvedValue(moderated(all.filter((c) => c.id !== 3), 2))
        removeComment.mockResolvedValue(null)
        await show()
        expect(texts()).toEqual(['Comment 3', 'Comment 2'])
        await userEvent.click(button(row('Comment 3'), 'Remove comment by Fan 3'))
        await waitFor(() => expect(texts()).toEqual(['Comment 2', 'Comment 1']))
    })

    it('of the last comment takes the strip away and moves focus to the full list', async () => {
        confirm.mockReturnValue(true)
        fetchComments.mockResolvedValue(moderated([comment(1)]))
        removeComment.mockRejectedValue(refusal(404, 'That comment is no longer there.')) // already gone: the same result
        await show()
        await userEvent.click(button(row('Comment 1'), 'Remove comment by Fan 1'))
        await waitFor(() => expect(strip()).toBeNull())
        expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'All fan comments · 0' }))
    })

    it('says why it failed and keeps the comment', async () => {
        confirm.mockReturnValue(true)
        fetchComments.mockResolvedValue(moderated([comment(1)]))
        removeComment.mockRejectedValue(refusal(403, 'Admin access required'))
        await show()
        await userEvent.click(button(row('Comment 1'), 'Remove comment by Fan 1'))
        expect(within(row('Comment 1')).getByRole('alert').textContent).toBe('Admin access required')
        expect(button(row('Comment 1'), 'Remove comment by Fan 1').disabled).toBe(false)
    })
})
