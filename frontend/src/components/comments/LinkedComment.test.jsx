// @vitest-environment jsdom
import React from 'react'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContextObject } from '../../context/useAuth'
import { ApiError } from '../../services/api'
import { deleteComment, fetchComments } from '../../services/commentsApi'
import CommentsSection from './CommentsSection'
import { confirm, render } from '../../test/confirm'

// Links to one comment: /results/7#comment-5, as in "Rahim liked your comment".

vi.mock('../../services/commentsApi', () => ({ fetchComments: vi.fn(), deleteComment: vi.fn() }))

const MATCH = { id: 7, home_team: { id: 81, name: 'FC Barcelona' }, away_team: { id: 92, name: 'Real Sociedad' } }
const USER = { id: 'me-1', fullName: 'Dipto Dev Nath', avatarUrl: null }
const comment = (id) => ({
    id, body: `Comment ${id}`, author_name: `Fan ${id}`, author_avatar: null, fan_team_id: null, like_count: 0,
    created_at: new Date().toISOString(), edited_at: null, is_mine: true, liked_by_me: false,
})
/** The server's answer for a match with comments n, n-1, ... 1. */
const serve = (n) => (_, { limit }) =>
    Promise.resolve({ top: [], comments: Array.from({ length: Math.min(n, limit) }, (_, i) => comment(n - i)), total: n })

const scrolled = [] // the elements scrolled to
const show = (address) =>
    render(
        <AuthContextObject.Provider value={{ user: USER }}>
            <MemoryRouter initialEntries={[address]}>
                <Link to="/results/7#comment-5">Liked 5</Link>
                <Link to="/results/7#comment-30">Liked 30</Link>
                <Routes>
                    <Route path="/results/:id" element={<CommentsSection match={MATCH} />} />
                </Routes>
            </MemoryRouter>
        </AuthContextObject.Provider>,
    )
const item = async (id) => (await screen.findByText(`Comment ${id}`)).closest('li')
const heading = () => screen.getByRole('heading', { level: 2 })
const GONE = 'That comment is no longer there.'

beforeEach(() => {
    vi.resetAllMocks()
    scrolled.length = 0
    Element.prototype.scrollIntoView = function scrollIntoView() {
        scrolled.push(this)
    }
})
afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    delete Element.prototype.scrollIntoView
})

describe('a link to one comment', () => {
    it('scrolls to it and moves focus there, once', async () => {
        fetchComments.mockImplementation(serve(8))
        show('/results/7#comment-5')
        const five = await item(5)
        await waitFor(() => expect(document.activeElement).toBe(five))
        await userEvent.click(screen.getByRole('radio', { name: 'Most liked' })) // renders again and loads again
        await waitFor(() => expect(fetchComments).toHaveBeenCalledTimes(2))
        expect(scrolled).toEqual([five])
        expect(screen.queryByText(GONE)).toBeNull()
    })

    it('stays on the comment while the page above it grows, until the reader does something', async () => {
        let grow
        const disconnect = vi.fn()
        vi.stubGlobal(
            'ResizeObserver',
            class {
                constructor(callback) {
                    grow = callback
                }
                observe() {}
                disconnect = disconnect
            },
        )
        fetchComments.mockImplementation(serve(8))
        show('/results/7#comment-5')
        const five = await item(5)
        await waitFor(() => expect(scrolled).toEqual([five]))
        grow()
        expect(scrolled).toEqual([five, five])
        expect(disconnect).not.toHaveBeenCalled()
        window.dispatchEvent(new Event('wheel'))
        expect(disconnect).toHaveBeenCalledTimes(1)
    })

    it('works again from the same page, also for the same comment', async () => {
        fetchComments.mockImplementation(serve(8))
        show('/results/7')
        const five = await item(5)
        expect(scrolled).toEqual([])
        await userEvent.click(screen.getByRole('link', { name: 'Liked 5' }))
        await userEvent.click(screen.getByRole('link', { name: 'Liked 5' }))
        expect(scrolled).toEqual([five, five])
        expect(document.activeElement).toBe(five)
    })

    it('loads the rest when the comment isn’t among the first 20', async () => {
        fetchComments.mockImplementation(serve(60))
        show('/results/7#comment-30')
        const thirty = await item(30)
        await waitFor(() => expect(scrolled).toEqual([thirty]))
        expect(fetchComments.mock.calls.map(([, options]) => options)).toEqual([
            { sort: 'newest', limit: 20 },
            { sort: 'newest', limit: 200 },
        ])
        expect(document.activeElement).toBe(thirty)
    })

    it('says so when the comment was deleted, and goes to the comments', async () => {
        fetchComments.mockImplementation(serve(3))
        show('/results/7#comment-5')
        expect(await screen.findByText(GONE)).toBeTruthy()
        expect(scrolled).toEqual([heading()])
        expect(document.activeElement).toBe(heading())
    })

    it('doesn’t call a comment gone when the rest couldn’t be loaded, and finds it on the next try', async () => {
        fetchComments.mockImplementation((id, options) =>
            options.limit === 20 ? serve(60)(id, options) : Promise.reject(new ApiError('Busy', 503, { detail: 'Busy' })),
        )
        show('/results/7#comment-30')
        const again = await screen.findByRole('button', { name: 'Try again' })
        expect(screen.queryByText(GONE)).toBeNull()
        expect(scrolled).toEqual([])
        fetchComments.mockImplementation(serve(60))
        await userEvent.click(again)
        const thirty = await item(30)
        await waitFor(() => expect(scrolled).toEqual([thirty]))
    })

    it('says only "Comment deleted." when you delete it yourself', async () => {
        fetchComments.mockImplementation(serve(8))
        deleteComment.mockResolvedValue(null)
        show('/results/7#comment-5')
        confirm.mockReturnValue(true)
        await userEvent.click(within(await item(5)).getByRole('button', { name: 'Delete your comment' }))
        await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Comment deleted.'))
        expect(screen.queryByText(GONE)).toBeNull()
    })

    it('ignores other addresses', async () => {
        fetchComments.mockImplementation(serve(60))
        show('/results/7#comment-5x')
        await item(60)
        expect(scrolled).toEqual([])
        expect(fetchComments).toHaveBeenCalledTimes(1)
    })
})
