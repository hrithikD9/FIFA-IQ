// @vitest-environment jsdom
import React from 'react'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../services/api'
import { hideProfile, showProfile } from '../../services/commentsApi'
import { fetchAuthorCard, fetchFanCard } from '../../services/fansApi'
import { fetchTeams } from '../../services/teamApi'
import CommentItem from '../comments/CommentItem'
import TopComments from '../comments/TopComments'
import Leaderboard from '../league/Leaderboard'
import { confirm, render } from '../../test/confirm'

vi.mock('../../services/fansApi', () => ({ fetchAuthorCard: vi.fn(), fetchFanCard: vi.fn() }))
vi.mock('../../services/commentsApi', () => ({ hideProfile: vi.fn(), showProfile: vi.fn() }))
vi.mock('../../services/teamApi', () => ({ fetchTeams: vi.fn() }))

const TEAMS = [
    { id: 81, name: 'FC Barcelona', tla: 'FCB', league: 'Primera Division', logo_url: 'https://c/81.png', club_colors: 'Red / Blue' },
    { id: 760, name: 'Spain', tla: 'ESP', league: 'International', flag_url: 'https://c/760.svg', logo_url: null },
]
const said = (n, extra = {}) => ({ body: `Said ${n}`, like_count: 0, created_at: '2026-12-01T10:00:00Z', link: `/results/7#comment-${n}`, match: 'Barça vs Sevilla', ...extra })
const FULL = {
    is_you: false, name: 'Ana Maria', avatar_url: 'https://p/ana.webp', club_id: 81, national_team_id: 760, member_since: '2026-03', badge: 'moderator',
    league: { rank: 4, points: 31, graded: 12, correct: 7, accuracy: 0.583, beat_ai: { times: 4, matches: 11 } },
    comments: { total: 9, likes: 14, top: said(1, { like_count: 6 }), latest: [said(3, { match: null, link: '/results/8#comment-2-reply-3' }), said(2)] },
}
const HIDDEN = { is_you: false, name: 'Fan ab12', avatar_url: null, club_id: 81 }
const MATCH = { id: 7, home_team: { id: 81, name: 'FC Barcelona' }, away_team: { id: 92, name: 'Real Sociedad' } }
const comment = (id, extra = {}) => ({
    id, parent_id: null, body: `Comment ${id}`, author_name: `Fan ${id}`, author_avatar: 'https://p/f.webp', author_club_id: null, fan_team_id: null,
    like_count: 0, reply_count: 0, created_at: '2026-12-01T10:00:00Z', edited_at: null, is_mine: false, liked_by_me: false, ...extra,
})
const row = (name, extra = {}) => ({
    name, points_per_pick: 1, points: 10, rank: 1, round_points: 0, graded: 10, picks: 10, is_you: false, is_model: false, avatar_url: null, public_id: null, ...extra,
})
const Where = () => {
    const { pathname, hash } = useLocation()
    return <p data-testid="where">{pathname + hash}</p>
}
const show = (children) => render(<MemoryRouter initialEntries={['/page']}>{children}<Where /></MemoryRouter>)
const item = (c = comment(5)) => <ul><CommentItem comment={c} match={MATCH} actions={{ onLike: vi.fn() }} /></ul>
const card = () => screen.getByRole('dialog')
const openFrom = async (name = 'Fan 5') => userEvent.click(screen.getByRole('button', { name }))
const facts = () => [...card().querySelectorAll('dl > div')].map((d) => [d.querySelector('dt').textContent, d.querySelector('dd').textContent])

beforeEach(() => {
    vi.resetAllMocks()
    confirm.mockReturnValue(true)
    fetchTeams.mockResolvedValue(TEAMS)
    fetchAuthorCard.mockResolvedValue(FULL)
    fetchFanCard.mockResolvedValue(FULL)
    // jsdom has no showModal(); the browser's part (focus kept inside and given back, Escape) was checked in Chromium.
    window.HTMLDialogElement.prototype.showModal = vi.fn(function showModal() {
        this.open = true
    })
    window.HTMLDialogElement.prototype.close = vi.fn(function close() {
        this.open = false
        this.dispatchEvent(new Event('close'))
    })
})
afterEach(() => {
    vi.restoreAllMocks()
    delete window.HTMLDialogElement.prototype.showModal
    delete window.HTMLDialogElement.prototype.close
})

describe('opening a card', () => {
    it.each([['the name', 'Fan 5'], ['the photo', 'Fan 5’s fan card']])('from %s on a comment, and only then does it load', async (_, name) => {
        show(item())
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(fetchAuthorCard).not.toHaveBeenCalled()
        await openFrom(name)
        expect(await within(card()).findByRole('heading', { name: 'Ana Maria' })).toBeTruthy()
        expect(fetchAuthorCard.mock.calls.map(([id]) => id)).toEqual([5])
        expect(window.HTMLDialogElement.prototype.showModal).toHaveBeenCalledTimes(1)
        expect(screen.getByTestId('where').textContent).toBe('/page') // the address stays
    })

    it('from the top comments, each with its own author', async () => {
        show(<TopComments comments={[comment(5), comment(6)]} total={2} match={MATCH} onLike={vi.fn()} heading={React.createRef()} />)
        await openFrom('Fan 6')
        await openFrom('Fan 5’s fan card')
        expect(fetchAuthorCard.mock.calls.map(([id]) => id)).toEqual([6, 5])
    })

    it('from the leaderboard, only for rows with a public id', async () => {
        const rows = [
            row('Ana', { public_id: 'p1', avatar_url: 'https://p/ana.webp' }), row('AM', { rank: 2 }), row('Anonymous fan', { rank: 3, is_you: true }), row('FIFA-IQ model', { rank: 4, is_model: true }),
        ]
        show(<Leaderboard ranked={rows} unranked={[row('Ben', { rank: null, public_id: 'p2' })]} />)
        expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Ana’s fan card', 'Ana', 'Ben’s fan card', 'Ben'])
        await openFrom('Ben')
        expect(await within(card()).findByRole('heading', { name: 'Ana Maria' })).toBeTruthy()
        expect(fetchFanCard.mock.calls.map(([id]) => id)).toEqual(['p2'])
        expect(fetchAuthorCard).not.toHaveBeenCalled()
    })

    it('the keyboard stops once per person, at the name', async () => {
        show(item())
        await userEvent.tab()
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Fan 5' }))
        expect(screen.getByRole('button', { name: 'Fan 5’s fan card' }).tabIndex).toBe(-1)
        await userEvent.keyboard('{Enter}')
        expect(card()).toBeTruthy()
    })
})

describe('the card', () => {
    it('shows everything that was approved', async () => {
        show(item())
        await openFrom()
        await within(card()).findByText('FC Barcelona')
        const box = within(card())
        expect(card().querySelector('img').getAttribute('src')).toBe('https://p/ana.webp')
        for (const text of ['Moderator', 'Member since March 2026', 'Spain']) expect(box.getByText(text)).toBeTruthy()
        expect([...card().querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual(['https://p/ana.webp', 'https://c/81.png', 'https://c/760.svg'])
        expect(facts()).toEqual([
            ['Rank', '#4'], ['Points', '31'], ['Accuracy', '58%7 of 12 picks'], ['Beat the AI', '4 timesin 11 matches'], ['Comments', '9'], ['Likes received', '14'],
        ])
        const links = (name) => within(box.getByRole('region', { name })).getAllByRole('link').map((a) => a.getAttribute('href'))
        expect(links('Most liked comment')).toEqual(['/results/7#comment-1'])
        expect(links('Latest comments')).toEqual(['/results/8#comment-2-reply-3', '/results/7#comment-2'])
        expect(box.getByText('Open the match →')).toBeTruthy() // its name isn't known
        expect(box.queryByRole('button', { name: /profile/ })).toBeNull()
        expect(box.queryByText('You')).toBeNull()
    })

    it('is in the club’s colours, or the usual ones without a club', async () => {
        show(item())
        await openFrom()
        await waitFor(() => expect(card().dataset.clubTheme).toBe('on'))
        expect(card().style.getPropertyValue('--club-primary')).toBe('#A50044')
        expect(card().style.getPropertyValue('--card-dark-tint')).toMatch(/^#/)
        expect(card().innerHTML).toContain('var(--card-tint)')
        fireEvent.click(within(card()).getByRole('button', { name: 'Close' }))
        fetchAuthorCard.mockResolvedValue({ ...FULL, club_id: null, national_team_id: null })
        await openFrom()
        await within(card()).findByRole('heading', { name: 'Ana Maria' })
        expect(card().dataset.clubTheme).toBeUndefined()
        expect(card().innerHTML).not.toContain('var(--card-tint)')
        expect(within(card()).queryByText('Spain')).toBeNull()
    })

    it('puts white behind the club’s crest in dark mode, and behind nothing else', async () => {
        show(item())
        await openFrom()
        await within(card()).findByText('FC Barcelona')
        expect([...card().querySelectorAll('[class*="bg-white"]')].map((e) => [e.className.match(/\S*bg-white\S*/)[0], e.querySelector('img')?.getAttribute('src')])).toEqual([
            ['dark:has-[img]:bg-white!', 'https://c/81.png'],
        ])
    })

    it('keeps the close button in a bar above the part that scrolls', async () => {
        show(item())
        await openFrom()
        const name = await within(card()).findByRole('heading', { name: 'Ana Maria' })
        const [bar, scrolls] = card().children
        expect(bar.contains(within(card()).getByRole('button', { name: 'Close' }))).toBe(true)
        expect(scrolls.contains(name) && scrolls.className.includes('overflow-y-auto')).toBe(true)
    })

    it('has no league part when the server sends none, and says when there are no comments', async () => {
        fetchAuthorCard.mockResolvedValue({ ...FULL, is_you: true, badge: null, league: null, comments: { total: 0, likes: 0, top: null, latest: [] } })
        show(item())
        await openFrom()
        expect(await within(card()).findByText('No comments yet.')).toBeTruthy()
        expect(card().textContent).not.toMatch(/League|Rank|Beat the AI|Most liked|Latest/)
        expect(within(card()).getByText('You')).toBeTruthy()
    })

    it('before the first ranking and the first graded pick', async () => {
        fetchAuthorCard.mockResolvedValue({ ...FULL, league: { rank: null, points: 0, graded: 0, correct: 0, accuracy: null, beat_ai: { times: 1, matches: 1 } } })
        show(item())
        await openFrom()
        await within(card()).findByText('Not ranked yet')
        expect(facts().slice(0, 4)).toEqual([['Rank', '–Not ranked yet'], ['Points', '0'], ['Accuracy', '–No graded picks yet'], ['Beat the AI', '1 timein 1 match']])
    })

    it('of a hidden profile has the neutral name and the club, and nothing else', async () => {
        fetchAuthorCard.mockResolvedValue(HIDDEN)
        show(item())
        await openFrom()
        expect(await within(card()).findByText('FC Barcelona')).toBeTruthy()
        expect(within(card()).getByRole('heading', { name: 'Fan ab12' })).toBeTruthy()
        expect(card().textContent).not.toMatch(/Member|League|Comments|Likes|hidden|moderator/i)
        expect([...card().querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual(['https://c/81.png'])
    })
})

describe('loading, errors and closing', () => {
    it('says that it loads, and lets you close it meanwhile', async () => {
        fetchAuthorCard.mockReturnValue(new Promise(() => {}))
        show(item())
        await openFrom()
        expect(within(card()).getByText('Loading the fan card…')).toBeTruthy()
        expect(document.body.style.overflow).toBe('hidden')
        fireEvent.click(within(card()).getByRole('button', { name: 'Close' }))
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(document.body.style.overflow).toBe('')
        expect(fetchAuthorCard.mock.calls[0][1].aborted).toBe(true)
    })

    it('meanwhile has what the page has: name, photo and club, in its colours', async () => {
        fetchAuthorCard.mockReturnValue(new Promise(() => {}))
        show(item(comment(5, { author_club_id: 81 })))
        await openFrom(/^Fan 5(?!’)/)
        expect(await within(card()).findByText('FC Barcelona')).toBeTruthy()
        expect(within(card()).getByRole('heading', { name: 'Fan 5' })).toBeTruthy()
        expect([...card().querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual(['https://p/f.webp', 'https://c/81.png'])
        expect(card().dataset.clubTheme).toBe('on')
        expect(within(card()).getByText('Loading the fan card…')).toBeTruthy()
        expect(card().textContent).not.toMatch(/Member since|League|nothing more/)
    })

    it('meanwhile has the name and photo of a leaderboard row', async () => {
        fetchFanCard.mockReturnValue(new Promise(() => {}))
        show(<Leaderboard ranked={[row('Ana', { public_id: 'p1', avatar_url: 'https://p/ana.webp' })]} />)
        await openFrom('Ana')
        expect(within(card()).getByRole('heading', { name: 'Ana' })).toBeTruthy()
        expect([...card().querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual(['https://p/ana.webp'])
    })

    it('of a hidden profile meanwhile has only the neutral name and the club too', async () => {
        fetchAuthorCard.mockReturnValue(new Promise(() => {}))
        show(item(comment(5, { author_name: 'Fan ab12', author_avatar: null, author_club_id: 81 })))
        await openFrom(/^Fan ab12(?!’)/)
        await within(card()).findByText('FC Barcelona')
        expect(within(card()).getByRole('heading', { name: 'Fan ab12' })).toBeTruthy()
        expect([...card().querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual(['https://c/81.png'])
    })

    it('has placeholders that show on the card and stand still with reduced motion', async () => {
        fetchAuthorCard.mockReturnValue(new Promise(() => {}))
        show(item())
        await openFrom()
        const bones = [...card().querySelectorAll('[data-loading]')]
        expect(bones).toHaveLength(3)
        expect(bones.every((b) => b.className.includes('bg-fi-muted/30!') && b.className.includes('motion-reduce:animate-none'))).toBe(true)
    })

    it('says why it failed, and tries again', async () => {
        fetchAuthorCard.mockRejectedValueOnce(new ApiError('x', 503, { detail: 'Profiles aren’t available right now.' }))
        show(item())
        await openFrom()
        expect((await within(card()).findByRole('alert')).textContent).toContain('Profiles aren’t available right now.')
        let answer
        fetchAuthorCard.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
        await userEvent.click(within(card()).getByRole('button', { name: 'Try again' }))
        expect(within(card()).queryByRole('alert')).toBeNull()
        expect(within(card()).getByText('Loading the fan card…')).toBeTruthy()
        expect(document.activeElement).toBe(within(card()).getByRole('button', { name: 'Close' }))
        answer(FULL)
        expect(await within(card()).findByRole('heading', { name: 'Ana Maria' })).toBeTruthy()
    })

    it('someone who is gone: no use trying again', async () => {
        fetchAuthorCard.mockRejectedValue(new ApiError('x', 404, { detail: 'This profile isn’t available.' }))
        show(item())
        await openFrom()
        expect((await within(card()).findByRole('alert')).textContent).toBe('This profile isn’t available.')
        expect(within(card()).getByRole('heading').textContent).toBe('Fan card') // no name or photo beside it
        expect(card().querySelector('img')).toBeNull()
        expect(within(card()).queryByRole('button', { name: 'Try again' })).toBeNull()
    })

    it('closes with a click beside it, not inside', async () => {
        show(item())
        await openFrom()
        fireEvent.click(await within(card()).findByRole('heading', { name: 'Ana Maria' }))
        expect(card()).toBeTruthy()
        fireEvent.click(card())
        expect(screen.queryByRole('dialog')).toBeNull()
    })

    it('Escape closes only the card', async () => {
        const behind = vi.fn()
        window.addEventListener('keydown', behind)
        show(item())
        await openFrom()
        fireEvent.keyDown(card(), { key: 'Escape' })
        expect(behind).not.toHaveBeenCalled()
        window.removeEventListener('keydown', behind)
    })

    it('a comment on it closes it and goes there', async () => {
        show(item())
        await openFrom()
        await userEvent.click(await within(card()).findByRole('link', { name: /Said 1/ }))
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(screen.getByTestId('where').textContent).toBe('/results/7#comment-1')
    })
})

describe('for moderators', () => {
    const moderated = (fan, hidden) => ({ ...fan, moderation: { public_id: 'p1', hidden } })

    it('hides the profile after asking, and shows the card as it is then', async () => {
        fetchFanCard.mockResolvedValue(moderated(FULL, false))
        const onProfileChanged = vi.fn()
        confirm.mockReturnValueOnce(false)
        show(<Leaderboard ranked={[row('Ana', { public_id: 'p1' })]} onProfileChanged={onProfileChanged} />)
        await openFrom('Ana')
        const hide = await within(card()).findByRole('button', { name: 'Hide Ana Maria’s profile' })
        await userEvent.click(hide)
        expect(hideProfile).not.toHaveBeenCalled()
        fetchFanCard.mockResolvedValue(moderated(HIDDEN, true))
        await userEvent.click(hide)
        expect(confirm).toHaveBeenCalledTimes(2)
        expect(hideProfile.mock.calls).toEqual([['p1']])
        const again = await within(card()).findByRole('button', { name: 'Show Fan ab12’s profile again' })
        expect(within(card()).getByRole('status').textContent).toBe('Ana Maria’s profile is hidden.')
        expect(card().querySelector('dl')).toBeNull()
        expect(document.activeElement).toBe(again)
        expect(onProfileChanged).toHaveBeenCalledTimes(1)

        fetchFanCard.mockResolvedValue(moderated(FULL, false))
        await userEvent.click(again)
        expect(showProfile.mock.calls).toEqual([['p1']])
        expect(await within(card()).findByRole('heading', { name: 'Ana Maria' })).toBeTruthy()
    })

    it('doesn’t go back to the page’s name if the card fails to load after hiding', async () => {
        fetchFanCard.mockResolvedValue(moderated(FULL, false))
        show(<Leaderboard ranked={[row('Ana', { public_id: 'p1' })]} />)
        await openFrom('Ana')
        const hide = await within(card()).findByRole('button', { name: 'Hide Ana Maria’s profile' })
        fetchFanCard.mockRejectedValueOnce(new ApiError('x', 503, { detail: 'Not now.' }))
        await userEvent.click(hide)
        const retry = await within(card()).findByRole('button', { name: 'Try again' })
        fetchFanCard.mockReturnValue(new Promise(() => {}))
        await userEvent.click(retry)
        expect(within(card()).getByText('Loading the fan card…')).toBeTruthy()
        expect(within(card()).getByRole('heading').textContent).toBe('Fan card')
    })
})
