// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import League from './League'

const status = vi.hoisted(() => ({ demo: false }))
const api = vi.hoisted(() => ({}))
vi.mock('../components/tour/PageTour', () => ({ default: () => null })) // needs a signed-in user; tested on its own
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

const renderLeague = () =>
    render(
        <MemoryRouter>
            <League />
        </MemoryRouter>,
    )

describe('League page', () => {
    it("states the club model's tested numbers and compares you with the model on your matches", async () => {
        renderLeague()
        expect(
            screen.getByText(
                'Club model tested on the 2025/26 season: 51.4% correct over 1,940 matches, versus 44.6% for always picking the home team.',
            ),
        ).toBeTruthy()
        expect(await screen.findByText(/on the 3 matches you picked: you 5 points, the model 2/)).toBeTruthy()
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
        expect(screen.queryByText(/You vs the model/)).toBeNull()
    })
})
