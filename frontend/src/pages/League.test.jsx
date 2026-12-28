// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TOURS } from '../utils/tours'
import League from './League'

const status = vi.hoisted(() => ({ demo: false }))
const api = vi.hoisted(() => ({}))
vi.mock('../components/tour/PageTour', () => ({ default: () => null })) // needs a signed-in user; tested on its own
vi.mock('../context/useAuth', () => ({ useAuth: () => ({ user: { fullName: 'Hana Sample' } }) }))
vi.mock('../services/publicApi', () => ({ fetchStatus: vi.fn(async () => status) }))
vi.mock('../services/leagueApi', () => (Object.assign(api, {
    fetchLeagueFixtures: vi.fn(async () => ({ fixtures: [], meta: {} })),
    fetchLeaderboard: vi.fn(async () => ({ season_start: '2026-08-01', min_graded: 10, ranked: [], unranked: [] })),
    fetchLeagueMe: vi.fn(async () => ({
        you: null,
        head_to_head: { matches: 3, you: 5, model: 2 },
        last_round: { start: '2026-11-30', end: '2026-12-06', matches: [] },
    })),
    saveLeaguePick: vi.fn(),
})))

// The card itself is tested in components/fans/FanCard.test.jsx.
vi.mock('../components/fans/FanCard', () => ({ default: ({ onProfileChanged }) => <button onClick={onProfileChanged}>Profile changed</button> }))

const renderLeague = (state) =>
    render(
        <MemoryRouter initialEntries={[{ pathname: '/league', state }]}>
            <League />
        </MemoryRouter>,
    )

describe('League page', () => {
    it("states the club model's tested numbers and compares you with the model on your matches", async () => {
        const { container } = renderLeague()
        expect(screen.getByRole('heading', { level: 1, name: 'Fan vs AI League' })).toBeTruthy()
        expect(screen.getByRole('link', { name: 'FIFA-IQ model' }).getAttribute('href')).toBe('/predict')
        const tested = 'For club matches the model uses club Elo. On the 2025/26 season it was right in 51.4% of 1,940 matches; always picking the home team gives 44.6%.'
        expect(container.textContent.endsWith(tested)).toBe(true)
        expect(await screen.findByText('Points on the 3 matches you picked. You lead by 3.')).toBeTruthy()
        expect(screen.getByText('30 November to 6 December')).toBeTruthy()
        expect(await screen.findByText('No open matches')).toBeTruthy()
        expect(screen.queryByText('Leaderboard includes sample demo players.')).toBeNull()
    })

    it('reads the leaderboard again after a profile was hidden on a fan card', async () => {
        const ana = { name: 'Ana', public_id: 'p1', rank: 1, points_per_pick: 1, points: 10, round_points: 0, graded: 10, picks: 10 }
        api.fetchLeaderboard.mockResolvedValueOnce({ season_start: '2026-08-01', min_graded: 10, ranked: [ana], unranked: [] })
        renderLeague()
        fireEvent.click(await screen.findByRole('button', { name: 'Ana' }))
        api.fetchLeaderboard.mockResolvedValueOnce({ season_start: '2026-08-01', min_graded: 10, ranked: [{ ...ana, name: 'Anonymous fan', public_id: null }], unranked: [] })
        fireEvent.click(screen.getByRole('button', { name: 'Profile changed' }))
        expect(await screen.findByText('Anonymous fan')).toBeTruthy()
    })

    it('says the leaderboard includes sample players in demo mode', async () => {
        status.demo = true
        renderLeague()
        expect(await screen.findByText('Leaderboard includes sample demo players.')).toBeTruthy()
        status.demo = false
    })

    it('shows a friendly error for the last round without hiding the leaderboard', async () => {
        const error = Object.assign(new Error("The prediction league isn't available right now. Please try again in a moment."), { status: 503 })
        api.fetchLeagueMe.mockRejectedValueOnce(error)
        renderLeague()
        const lastRound = screen.getByRole('region', { name: 'Last round' })
        expect(await within(lastRound).findByText("Couldn't load the league")).toBeTruthy()
        expect(within(lastRound).getByText(/isn't available right now/)).toBeTruthy()
        expect(within(lastRound).queryByText(/football data/)).toBeNull()
        expect(await screen.findByText('No picks yet')).toBeTruthy()
    })

    it('still shows the last round when you vs the model is unavailable', async () => {
        api.fetchLeagueMe.mockResolvedValueOnce({ head_to_head: null, last_round: { start: '2026-12-07', end: '2026-12-13', matches: [] } })
        renderLeague()
        expect(await screen.findByText('No finished round yet')).toBeTruthy()
        expect(screen.getByText('Your points against the model can’t be shown right now.')).toBeTruthy()
    })
})

describe('choosing a match', () => {
    const fixture = (id) => ({
        match: { id, utc_date: `2099-01-0${id}T19:00:00Z`, competition: { name: 'La Liga' }, home_team: { id: id * 10, name: `Home ${id}` }, away_team: { id: id * 10 + 1, name: `Away ${id}` } },
        you: null,
        model: { pick: 'home', score: { home: 1, away: 0 }, probabilities: { home: 0.5, draw: 0.3, away: 0.2 }, explanation: '' },
    })
    const fixtures = [1, 2, 3, 4, 5, 6, 7].map(fixture)
    const scroll = vi.fn()
    // Where things are on the page: the list below the pick card on phones, beside it on wide screens.
    const layout = (listTop) => {
        Element.prototype.scrollIntoView = scroll
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () {
            return this.getAttribute('role') === 'group' ? { top: 0, bottom: 700 } : { top: listTop, bottom: listTop + 500 }
        })
    }
    const open = async (state) => {
        api.fetchLeagueFixtures.mockResolvedValue({ fixtures, meta: {} })
        const { container } = renderLeague(state)
        await screen.findByRole('region', { name: 'Open matches' })
        return container
    }
    const choose = (name) => fireEvent.click(within(screen.getByRole('region', { name: 'Open matches' })).getByRole('button', { name }))
    afterEach(() => {
        vi.restoreAllMocks()
        scroll.mockClear()
        delete Element.prototype.scrollIntoView
        api.fetchLeagueFixtures.mockImplementation(async () => ({ fixtures: [], meta: {} }))
    })

    it('on phones brings its pick card into view, with the keyboard; not on the first load', async () => {
        layout(720)
        await open()
        expect(scroll).not.toHaveBeenCalled()
        choose(/Home 3/)
        const card = screen.getByRole('group', { name: 'Home 3 vs Away 3' })
        expect(scroll.mock.contexts).toEqual([card])
        expect(document.activeElement).toBe(card)
        expect(screen.getByLabelText('Home 3 goals')).toBeTruthy()
    })

    it('beside the list nothing moves', async () => {
        layout(0)
        await open()
        choose(/Home 3/)
        expect(screen.getByLabelText('Home 3 goals')).toBeTruthy()
        expect(scroll).not.toHaveBeenCalled()
    })

    it('the match from the dashboard is selected and in the list, also after the first 5', async () => {
        layout(720)
        await open({ matchId: 7 })
        expect(screen.getByLabelText('Home 7 goals')).toBeTruthy()
        expect(document.querySelector('[aria-current="true"]').textContent).toContain('Home 7')
        expect(scroll).not.toHaveBeenCalled()
    })

    it('saving reads the matches, the leaderboard and your points again', async () => {
        await open()
        const reads = [api.fetchLeagueFixtures, api.fetchLeaderboard, api.fetchLeagueMe]
        const before = reads.map((r) => r.mock.calls.length)
        api.saveLeaguePick.mockResolvedValueOnce({})
        fireEvent.click(screen.getByRole('radio', { name: /^Away 1 win/ }))
        fireEvent.click(screen.getByRole('button', { name: 'Save pick' }))
        expect(await screen.findByText('Saved')).toBeTruthy()
        expect(api.saveLeaguePick).toHaveBeenCalledWith({ matchId: 1, pick: 'away', homeGoals: null, awayGoals: null })
        await waitFor(() => expect(reads.map((r) => r.mock.calls.length)).toEqual(before.map((n) => n + 1)))
        expect(screen.getByText('Saved')).toBeTruthy()
    })

    it('every step of the page tour has its place', async () => {
        const container = await open()
        const targets = TOURS.league.map((s) => s.target)
        expect(targets.length).toBeGreaterThan(3)
        for (const target of targets) expect(container.querySelector(target), target).toBeTruthy()
    })
})
