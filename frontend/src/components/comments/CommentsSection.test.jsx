// @vitest-environment jsdom
import React from 'react'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContextObject } from '../../context/useAuth'
import Scorecard from '../../pages/Scorecard'
import { ApiError } from '../../services/api'
import { deleteComment, editComment, fetchComments, postComment } from '../../services/commentsApi'
import { ToastProvider } from '../ToastContext'
import CommentsSection from './CommentsSection'
import { asked, confirm, render } from '../../test/confirm'

vi.mock('../../services/commentsApi', () => ({ fetchComments: vi.fn(), postComment: vi.fn(), editComment: vi.fn(), deleteComment: vi.fn() }))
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

const minutesAgo = (n) => new Date(Date.now() - n * 60_000).toISOString()
const comment = (id, extra = {}) => ({
    id, body: `Comment ${id}`, author_name: `Fan ${id}`, author_avatar: null, fan_team_id: null, like_count: 0,
    created_at: minutesAgo(2), edited_at: null, is_mine: false, liked_by_me: false, ...extra,
})
const page = (comments, total = comments.length) => ({ top: [], comments, total })
const refusal = (status, detail) => new ApiError(detail, status, { detail })

const show = async (user = USER) => {
    render(
        <AuthContextObject.Provider value={{ user }}>
            <MemoryRouter>
                <CommentsSection match={MATCH} />
            </MemoryRouter>
        </AuthContextObject.Provider>,
    )
    if (user) await waitFor(() => expect(document.querySelector('[data-loading]')).toBeNull())
}
const box = () => screen.getByLabelText('Your opinion on this match (English or Bangla, up to 500 characters)')
const postButton = () => screen.getByRole('button', { name: 'Post comment' })
const items = () => screen.queryAllByRole('listitem')
const item = (text) => screen.getByText(text).closest('li')

beforeEach(() => {
    vi.resetAllMocks()
    fetchComments.mockResolvedValue(page([]))
})
afterEach(() => vi.restoreAllMocks())

describe('reading comments', () => {
    it('shows each comment with its author, fan tag, time and text', async () => {
        fetchComments.mockResolvedValue(
            page([
                comment(3, { fan_team_id: 81, author_avatar: 'https://p/a.png' }),
                comment(2, { fan_team_id: 92, edited_at: minutesAgo(1) }),
                comment(1, { body: 'খুব ভালো ম্যাচ ছিল।', created_at: minutesAgo(15) }),
            ]),
        )
        await show()
        expect(screen.getByRole('heading', { level: 2, name: 'All fan comments · 3' })).toBeTruthy()
        expect(screen.getByRole('region', { name: 'All fan comments · 3' })).toBeTruthy()
        const [a, b, c] = items()
        expect(within(a).getByText('Barça fan')).toBeTruthy()
        expect(within(a).getByText('2 min ago')).toBeTruthy()
        expect(within(a).queryByText(/edited/)).toBeNull()
        expect(a.querySelector('img').getAttribute('src')).toBe('https://p/a.png')
        expect(within(b).getByText('Real Sociedad fan')).toBeTruthy()
        expect(within(b).getByText(/edited/)).toBeTruthy()
        expect(within(c).getByText('Neutral fan')).toBeTruthy()
        expect(within(c).getByText('খুব ভালো ম্যাচ ছিল।').lang).toBe('bn')
    })

    it('shows text as text, never as HTML', async () => {
        fetchComments.mockResolvedValue(page([comment(1, { body: '<img src=x onerror=alert(1)>' })]))
        await show()
        expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy()
        expect(items()[0].querySelector('img')).toBeNull()
    })

    it('invites the first comment', async () => {
        await show()
        expect(screen.getByText('No comments yet. Be the first.')).toBeTruthy()
        expect(screen.getByRole('heading', { name: 'All fan comments · 0' })).toBeTruthy()
    })

    it('doesn’t hold up the page tour while loading', () => {
        fetchComments.mockReturnValue(new Promise(() => {}))
        show(null) // signed out: nothing at all
        expect(document.body.textContent).toBe('')
        render(
            <AuthContextObject.Provider value={{ user: USER }}>
                <MemoryRouter>
                    <CommentsSection match={MATCH} />
                </MemoryRouter>
            </AuthContextObject.Provider>,
        )
        const placeholders = [...document.querySelectorAll('[data-loading]')]
        expect(placeholders.length).toBeGreaterThan(0)
        expect(placeholders.every((el) => el.closest('[data-lazy]'))).toBe(true)
    })

    it('explains a failed load and tries again', async () => {
        fetchComments.mockRejectedValueOnce(refusal(503, "Comments aren't available right now. Please try again in a moment."))
        await show()
        const alert = screen.getByRole('alert')
        expect(alert.textContent).toContain('Couldn’t load the comments')
        expect(alert.textContent).toContain("Comments aren't available right now.")
        fetchComments.mockResolvedValue(page([comment(1)]))
        await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
        expect(await screen.findByText('Comment 1')).toBeTruthy()
        expect(screen.queryByRole('alert')).toBeNull()
    })

    it('sorts by newest or most liked, keeping the list while it loads', async () => {
        fetchComments.mockResolvedValue(page([comment(2), comment(1)]))
        await show()
        expect(fetchComments.mock.calls[0].slice(0, 2)).toEqual([7, { sort: 'newest', limit: 20 }])
        expect(screen.getByRole('radio', { name: 'Newest' }).getAttribute('aria-checked')).toBe('true')
        let answer
        fetchComments.mockReturnValue(new Promise((resolve) => (answer = resolve)))
        await userEvent.click(screen.getByRole('radio', { name: 'Most liked' }))
        expect(fetchComments.mock.lastCall[1]).toEqual({ sort: 'liked', limit: 20 })
        expect(items()).toHaveLength(2)
        expect(screen.getByRole('list').getAttribute('aria-busy')).toBe('true')
        await act(async () => answer(page([comment(1), comment(2)])))
        expect(items().map((li) => li.querySelector('p').textContent)).toEqual(['Comment 1', 'Comment 2'])
    })

    it('keeps the list and says so when a new order can’t be loaded', async () => {
        fetchComments.mockResolvedValueOnce(page([comment(1)])).mockRejectedValueOnce(new TypeError('Failed to fetch'))
        await show()
        await userEvent.click(screen.getByRole('radio', { name: 'Most liked' }))
        expect((await screen.findByRole('alert')).textContent).toContain('We couldn’t reach the server.')
        expect(screen.getByText('Comment 1')).toBeTruthy()
    })

    it('shows more, and moves focus to the first added comment', async () => {
        const all = Array.from({ length: 25 }, (_, i) => comment(25 - i))
        fetchComments.mockImplementation(async (_, { limit }) => page(all.slice(0, limit), 25))
        await show()
        expect(items()).toHaveLength(20)
        await userEvent.click(screen.getByRole('button', { name: 'Show more' }))
        await waitFor(() => expect(items()).toHaveLength(25))
        expect(fetchComments.mock.lastCall[1]).toEqual({ sort: 'newest', limit: 40 })
        expect(document.activeElement).toBe(items()[20])
        expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull()
    })

    it('stops asking at 200 and says so', async () => {
        // One comment per 20 asked for, to keep the test light.
        fetchComments.mockImplementation(async (_, { limit }) => page(Array.from({ length: limit / 20 }, (_, i) => comment(230 - i)), 230))
        await show()
        for (let n = 2; n <= 10; n += 1) {
            await act(async () => screen.getByText('Show more').click())
            expect(items()).toHaveLength(n)
        }
        expect(fetchComments.mock.lastCall[1].limit).toBe(200)
        expect(screen.getByText('Showing the first 10 comments.')).toBeTruthy()
        expect(screen.queryByText('Show more')).toBeNull()
    })
})

describe('posting', () => {
    it('says who you are posting as and the rules, and counts characters', async () => {
        await show()
        const note = document.getElementById(box().getAttribute('aria-describedby'))
        expect(note.textContent).toBe('Posting as Dipto Dev Nath · Be respectful. Comments are checked for abuse and spam, and can be reported.')
        expect(box().placeholder).toBe('What did you think of the game?')
        expect(screen.getByText('0/500')).toBeTruthy()
        expect(postButton().disabled).toBe(true)
        await userEvent.type(box(), 'Visca')
        expect(screen.getByText('5/500')).toBeTruthy()
        expect(postButton().disabled).toBe(false)
        expect(document.body.textContent).not.toContain('secret@x.io')
    })

    it('adds the comment on top, clears the box and moves focus to it', async () => {
        fetchComments.mockResolvedValue(page([comment(1)]))
        postComment.mockResolvedValue(comment(2, { body: 'Visca!', author_name: 'Dipto Dev Nath', is_mine: true }))
        await show()
        await userEvent.type(box(), '  Visca!  ')
        await userEvent.click(postButton())
        await waitFor(() => expect(items()).toHaveLength(2))
        expect(postComment).toHaveBeenCalledWith(7, 'Visca!')
        expect(items()[0]).toBe(item('Visca!'))
        expect(document.activeElement).toBe(items()[0])
        expect(box().value).toBe('')
        expect(screen.getByRole('heading', { name: 'All fan comments · 2' })).toBeTruthy()
        expect(screen.getByRole('status').textContent).toBe('Comment posted.')
    })

    it.each([
        ['the word filter', 422, 'Your comment has a word that isn’t allowed here. Please change it and try again.'],
        ['the rate limit', 429, 'You can post one comment every 10 seconds. Try again in a moment.'],
    ])('shows the message of %s and keeps the text', async (_, status, detail) => {
        postComment.mockRejectedValueOnce(refusal(status, detail))
        await show()
        await userEvent.type(box(), 'My long thoughts')
        await userEvent.click(postButton())
        expect((await screen.findByRole('alert')).textContent).toBe(detail)
        expect(box().value).toBe('My long thoughts')
        expect(box().getAttribute('aria-describedby')).toContain(screen.getByRole('alert').id)
        expect(document.activeElement).toBe(box())
        // The same text can be sent again (the rate limit), and typing clears the message.
        expect(postButton().disabled).toBe(false)
        await userEvent.type(box(), '!')
        expect(screen.queryByRole('alert')).toBeNull()
    })

    it('stops a comment over 500 characters without cutting it', async () => {
        await show()
        await userEvent.click(box())
        await userEvent.paste('ক'.repeat(501))
        expect(box().value).toHaveLength(501)
        expect(screen.getByText('501/500')).toBeTruthy()
        expect(screen.getByRole('alert').textContent).toBe('Comments can be at most 500 characters.')
        expect(postButton().disabled).toBe(true)
        await userEvent.keyboard('{Backspace}')
        expect(postButton().disabled).toBe(false)
    })

    it('sends a comment once, however often the button is pressed', async () => {
        let answer
        postComment.mockReturnValue(new Promise((resolve) => (answer = resolve)))
        await show()
        await userEvent.type(box(), 'Hi')
        await userEvent.dblClick(postButton())
        expect(screen.getByRole('button', { name: 'Posting…' }).disabled).toBe(true)
        expect(box().readOnly).toBe(true)
        await act(async () => answer(comment(1, { is_mine: true })))
        expect(postComment).toHaveBeenCalledTimes(1)
    })

    it('doesn’t lose a comment posted while the list was still loading', async () => {
        const answers = []
        fetchComments.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
        const mine = comment(2, { is_mine: true })
        postComment.mockResolvedValue(mine)
        render(
            <AuthContextObject.Provider value={{ user: USER }}>
                <MemoryRouter>
                    <CommentsSection match={MATCH} />
                </MemoryRouter>
            </AuthContextObject.Provider>,
        )
        await userEvent.type(box(), 'Comment 2')
        await userEvent.click(postButton())
        await act(async () => answers[0](page([comment(1)]))) // asked before the post: out of date
        expect(items()).toHaveLength(0)
        await act(async () => answers.at(-1)(page([mine, comment(1)])))
        expect(items()).toHaveLength(2)
    })

    it('doesn’t lose a comment posted while a new order was loading', async () => {
        const mine = comment(2, { is_mine: true })
        fetchComments.mockResolvedValueOnce(page([comment(1)]))
        postComment.mockResolvedValue(mine)
        await show()
        let answer
        fetchComments.mockReturnValueOnce(new Promise((resolve) => (answer = resolve))).mockResolvedValue(page([comment(1), mine]))
        await userEvent.click(screen.getByRole('radio', { name: 'Most liked' }))
        await userEvent.type(box(), 'Comment 2')
        await userEvent.click(postButton())
        await act(async () => answer(page([comment(1)]))) // asked before the post: out of date
        expect(items()).toHaveLength(2)
        expect(fetchComments).toHaveBeenCalledTimes(3)
    })
})

describe('your own comments', () => {
    const mine = comment(2, { body: 'My comment', is_mine: true })
    const edit = () => screen.getByRole('button', { name: 'Edit your comment' })
    const del = () => screen.getByRole('button', { name: 'Delete your comment' })

    beforeEach(() => fetchComments.mockResolvedValue(page([comment(3), mine, comment(1)])))

    it('have Edit and Delete; other people’s don’t', async () => {
        await show()
        const actions = within(item('My comment')).getAllByRole('button').filter((b) => b.getAttribute('aria-haspopup') !== 'dialog') // not the name and photo
        expect(actions.map((b) => b.textContent)).toEqual(['0', 'Reply', 'Edit', 'Delete']) // 0: likes
        for (const text of ['Comment 3', 'Comment 1']) expect(within(item(text)).queryAllByRole('button', { name: /edit|delete/i })).toHaveLength(0)
    })

    it('can be edited in place', async () => {
        editComment.mockResolvedValue({ ...mine, body: 'My comment!', edited_at: minutesAgo(0) })
        await show()
        await userEvent.click(edit())
        const field = screen.getByLabelText('Edit your comment')
        expect(document.activeElement).toBe(field)
        expect(field.value).toBe('My comment')
        expect(screen.getByRole('button', { name: 'Save' }).disabled).toBe(true) // nothing changed yet
        await userEvent.type(field, '!')
        await userEvent.click(screen.getByRole('button', { name: 'Save' }))
        expect(await screen.findByText('My comment!')).toBeTruthy()
        expect(editComment).toHaveBeenCalledWith(2, 'My comment!')
        expect(within(item('My comment!')).getByText(/edited/)).toBeTruthy()
        await waitFor(() => expect(document.activeElement).toBe(edit()))
        expect(screen.getByRole('status').textContent).toBe('Comment updated.')
    })

    it('keep the edited text when the edit is refused, and the old one after Cancel', async () => {
        editComment.mockRejectedValue(refusal(422, 'Your comment has a word that isn’t allowed here.'))
        await show()
        await userEvent.click(edit())
        await userEvent.type(screen.getByLabelText('Edit your comment'), ' bad')
        await userEvent.click(screen.getByRole('button', { name: 'Save' }))
        expect((await screen.findByRole('alert')).textContent).toContain('isn’t allowed')
        expect(screen.getByLabelText('Edit your comment').value).toBe('My comment bad')
        await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        expect(screen.getByText('My comment')).toBeTruthy()
        await waitFor(() => expect(document.activeElement).toBe(edit()))
    })

    it('are deleted only after confirming, then focus moves to the next comment', async () => {
        confirm.mockReturnValue(false)
        await show()
        await userEvent.click(del())
        expect(confirm).toHaveBeenCalledWith('Delete this comment? This can’t be undone.')
        expect(asked.at(-1)).toMatchObject({ action: 'Delete', danger: true })
        expect(deleteComment).not.toHaveBeenCalled()
        confirm.mockReturnValue(true)
        deleteComment.mockResolvedValue(null)
        await userEvent.click(del())
        await waitFor(() => expect(items()).toHaveLength(2))
        expect(deleteComment).toHaveBeenCalledWith(2)
        expect(document.activeElement).toBe(item('Comment 1'))
        expect(screen.getByRole('heading', { name: 'All fan comments · 2' })).toBeTruthy()
        expect(screen.getByRole('status').textContent).toBe('Comment deleted.')
    })

    it('go to the heading when the last one is deleted, and one already gone just disappears', async () => {
        confirm.mockReturnValue(true)
        fetchComments.mockResolvedValue(page([mine]))
        deleteComment.mockRejectedValue(refusal(404, "That comment wasn't found among yours."))
        await show()
        await userEvent.click(del())
        expect(await screen.findByText('No comments yet. Be the first.')).toBeTruthy()
        expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'All fan comments · 0' }))
    })

    it('stay, with the reason, when deleting fails', async () => {
        confirm.mockReturnValue(true)
        deleteComment.mockRejectedValue(new TypeError('Failed to fetch'))
        await show()
        await userEvent.click(del())
        expect((await screen.findByRole('alert')).textContent).toMatch(/couldn’t reach the server/)
        expect(del().disabled).toBe(false)
        expect(items()).toHaveLength(3)
    })
})

it('is the last section of the scorecard, below the two columns', async () => {
    const { fetchMatch } = await import('../../services/footballApi')
    fetchMatch.mockResolvedValue({ match: MATCH, head_to_head: null, meta: {} })
    fetchComments.mockResolvedValue(page([comment(1)]))
    render(
        <ToastProvider>
            <AuthContextObject.Provider value={{ user: USER }}>
                <MemoryRouter initialEntries={['/results/7']}>
                    <Routes>
                        <Route path="/results/:matchId" element={<Scorecard />} />
                    </Routes>
                </MemoryRouter>
            </AuthContextObject.Provider>
        </ToastProvider>,
    )
    const section = await screen.findByRole('region', { name: 'All fan comments · 1' })
    expect(section.parentElement.lastElementChild).toBe(section)
    expect(section.previousElementSibling.className).toContain('grid')
})
