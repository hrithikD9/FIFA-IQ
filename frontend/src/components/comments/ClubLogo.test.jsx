// @vitest-environment jsdom
import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchComments, fetchReplies, postComment } from '../../services/commentsApi'
import { fetchTeams } from '../../services/teamApi'

// The author's club next to their name, in every place that shows it. The team list is kept per
// tab, so each test starts with new modules, as a new tab does.

vi.mock('../../services/commentsApi', () => ({ fetchComments: vi.fn(), fetchReplies: vi.fn(), postComment: vi.fn() }))
vi.mock('../../services/teamApi', () => ({ fetchTeams: vi.fn() }))

const TEAMS = [
    { id: 81, name: 'FC Barcelona', league: 'Primera Division', logo_url: 'https://c/81.png' },
    { id: 109, name: 'Juventus FC', league: 'Serie A', logo_url: 'https://c/109.png' },
    { id: 5, name: 'No Crest FC', league: 'Serie A', logo_url: null },
    { id: 760, name: 'Spain', league: 'International', flag_url: 'https://c/760.svg', logo_url: 'https://c/760.svg' },
]
const MATCH = { id: 7, home_team: { id: 81, name: 'FC Barcelona', short_name: 'Barça' }, away_team: { id: 92, name: 'Real Sociedad' } }
const USER = { id: 'me-1', fullName: 'Dipto Dev Nath', avatarUrl: null }

const comment = (id, extra = {}) => ({
    id, parent_id: null, body: `Comment ${id}`, author_name: `Fan ${id}`, author_avatar: null, author_club_id: null, fan_team_id: null, like_count: 0,
    reply_count: 0, created_at: new Date().toISOString(), edited_at: null, is_mine: false, liked_by_me: false, ...extra,
})
const page = (...comments) => ({ top: [], comments, total: comments.length })
const list = () => screen.getByRole('region', { name: /^All fan comments/ })
const strip = () => screen.getByRole('region', { name: 'Top fan comments' })
const item = (text, where = list()) => within(where).getByText(text).closest('li')
const later = () => act(async () => {})

let listeners
const send = (event, row) => act(async () => listeners[event]({ eventType: event, new: { external_match_id: 7, ...row }, old: { id: row.id } }))

const show = async (user = USER) => {
    vi.resetModules()
    const { AuthContextObject } = await import('../../context/useAuth')
    const { default: CommentsSection } = await import('./CommentsSection')
    const { default: TopCommentsSlot } = await import('./TopCommentsSlot')
    listeners = {}
    const channel = { on: (_, change, cb) => ((listeners[change.event] = cb), channel), subscribe: () => channel }
    render(
        <AuthContextObject.Provider value={{ user, supabase: { channel: () => channel, removeChannel: () => {} } }}>
            <MemoryRouter>
                <TopCommentsSlot />
                <CommentsSection match={MATCH} />
            </MemoryRouter>
        </AuthContextObject.Provider>,
    )
    await waitFor(() => expect(document.querySelector('[data-loading]')).toBeNull())
}

beforeEach(() => {
    vi.resetAllMocks()
    fetchTeams.mockResolvedValue(TEAMS)
})

describe('the author’s club', () => {
    it('is right after the name in the list, replies, top comments and "Posting as", with one request', async () => {
        fetchComments.mockResolvedValue(page(comment(2, { author_club_id: 81, like_count: 3, reply_count: 1, fan_team_id: 81 }), comment(1, { author_club_id: 109 })))
        fetchReplies.mockResolvedValue({ replies: [comment(3, { parent_id: 2, author_club_id: 109 })], total: 1 })
        await show({ ...USER, favoriteClub: { id: 109, name: 'Evil FC', crest: 'https://evil.example/x.png' } })
        await userEvent.click(screen.getByRole('button', { name: /View 1 reply/ }))
        await within(list()).findByText('Comment 3')

        const logo = (name, club, src) => {
            expect([name.lastChild.alt, name.lastChild.title, name.lastChild.src]).toEqual([club, club, src])
            expect(name.lastChild.previousSibling.nodeType).toBe(Node.TEXT_NODE)
        }
        logo(within(item('Comment 2')).getByText('Fan 2'), 'FC Barcelona', 'https://c/81.png')
        logo(within(item('Comment 1')).getByText('Fan 1'), 'Juventus FC', 'https://c/109.png')
        logo(within(item('Comment 3')).getByText('Fan 3'), 'Juventus FC', 'https://c/109.png')
        logo(within(item('Comment 2', strip())).getByText('Fan 2'), 'FC Barcelona', 'https://c/81.png')
        logo(screen.getByText('Dipto Dev Nath'), 'Juventus FC', 'https://c/109.png') // never the link saved on the account
        expect(within(item('Comment 1')).getByText('Neutral fan')).toBeTruthy()
        expect(within(item('Comment 2', strip())).getByText('Barça fan')).toBeTruthy()
        expect(fetchTeams).toHaveBeenCalledTimes(1)
    })

    it('is nothing at all without a club, and the team list isn’t loaded', async () => {
        fetchComments.mockResolvedValue(page(comment(1)))
        await show()
        expect(screen.getAllByText('Fan 1')[0].childNodes).toHaveLength(1)
        expect(screen.getByText('Dipto Dev Nath').childNodes).toHaveLength(1)
        expect(fetchTeams).not.toHaveBeenCalled()
    })

    it.each([['a national team', 760], ['a club not in the list', 999], ['a club without a crest', 5], ['a broken id', '81']])('is nothing for %s', async (_, id) => {
        fetchComments.mockResolvedValue(page(comment(2, { author_club_id: id }), comment(1, { author_club_id: 81 })))
        await show({ ...USER, favoriteClub: { id } })
        await within(list()).findByAltText('FC Barcelona')
        expect(within(item('Comment 2')).queryByRole('img')).toBeNull()
        expect(screen.getByText('Dipto Dev Nath').childNodes).toHaveLength(1)
    })

    it('is gone if its image can’t be loaded, and only that one', async () => {
        fetchComments.mockResolvedValue(page(comment(2, { author_club_id: 81 }), comment(1, { author_club_id: 109 })))
        await show()
        fireEvent.error(await within(list()).findByAltText('FC Barcelona'))
        expect(within(item('Comment 2')).getByText('Fan 2').childNodes).toHaveLength(1)
        expect(within(list()).getByAltText('Juventus FC')).toBeTruthy()
    })

    it('is nothing while the team list can’t be loaded; the next comment tries again', async () => {
        fetchTeams.mockRejectedValueOnce(new Error('down'))
        fetchComments.mockResolvedValue(page(comment(1, { author_club_id: 81 })))
        await show()
        await later()
        expect(within(item('Comment 1')).queryByRole('img')).toBeNull()
        expect(fetchTeams).toHaveBeenCalledTimes(1)
        await send('INSERT', comment(2, { author_club_id: 109 }))
        expect(await within(item('Comment 2')).findByAltText('Juventus FC')).toBeTruthy()
    })

    it('comes with live comments and replies, and follows a change of club', async () => {
        fetchComments.mockResolvedValue(page(comment(1, { reply_count: 1 })))
        fetchReplies.mockResolvedValue({ replies: [comment(2, { parent_id: 1 })], total: 1 })
        await show()
        await userEvent.click(screen.getByRole('button', { name: /View 1 reply/ }))
        await within(list()).findByText('Comment 2')
        await send('INSERT', comment(3, { author_club_id: 81 }))
        await send('INSERT', comment(4, { parent_id: 1, author_club_id: 109 }))
        expect(await within(item('Comment 3')).findByAltText('FC Barcelona')).toBeTruthy()
        expect(await within(item('Comment 4')).findByAltText('Juventus FC')).toBeTruthy()

        await send('UPDATE', comment(3, { author_club_id: 109 }))
        expect(within(item('Comment 3')).getByRole('img').alt).toBe('Juventus FC')
        await send('UPDATE', comment(3, { author_club_id: null }))
        expect(within(item('Comment 3')).queryByRole('img')).toBeNull()
        expect(fetchTeams).toHaveBeenCalledTimes(1)
    })

    it('is on a comment you just posted', async () => {
        fetchComments.mockResolvedValue(page())
        postComment.mockResolvedValue(comment(5, { author_club_id: 81, is_mine: true }))
        await show()
        await userEvent.type(screen.getByLabelText(/Your opinion on this match/), 'Visca')
        await userEvent.click(screen.getByRole('button', { name: 'Post comment' }))
        expect(await within(list()).findByAltText('FC Barcelona')).toBeTruthy()
    })
})
