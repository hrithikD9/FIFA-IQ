// @vitest-environment jsdom
// Detail pages keep a page heading (<h1>) when they can only show an error: the API is down,
// the link is invalid, or the item doesn't exist.
import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/ToastContext'
import { fetchTeam } from '../services/footballApi'
import { fetchLegend } from '../services/publicApi'
import LegendDetails from './LegendDetails'
import PlayerDetails from './PlayerDetails'
import Scorecard from './Scorecard'
import TeamDetails from './TeamDetails'

const down = () => Promise.reject(Object.assign(new Error('Football data is unavailable right now.'), { status: 503 }))

vi.mock('../components/tour/PageTour', () => ({ default: () => null })) // needs a signed-in user; tested on its own
vi.mock('../services/footballApi', () => ({
    fetchMatch: vi.fn(() => down()),
    fetchMatchDetails: vi.fn(() => down()),
    fetchPlayerPhotos: vi.fn(async () => ({ photos: {}, pending: 0 })),
    fetchTeam: vi.fn(() => down()),
    fetchTeamMatches: vi.fn(() => down()),
    fetchStandings: vi.fn(() => down()),
    fetchPlayer: vi.fn(() => down()),
    fetchScorers: vi.fn(() => down()),
}))
vi.mock('../services/publicApi', () => ({ fetchLegend: vi.fn(() => down()), fetchStatus: vi.fn(async () => ({ demo: false, news: false })) }))
vi.mock('../services/askApi', () => ({ fetchAskSuggestions: vi.fn(() => down()), askMatch: vi.fn(), askClub: vi.fn() }))
vi.mock('../hooks/useMyClub', () => ({ useMyClub: () => ({ teamId: 81 }) }))
vi.mock('../hooks/usePlayerPhotos', () => ({ usePlayerPhotos: () => ({}), useSquadPhotos: () => ({}) }))

const renderAt = (url) =>
    render(
        <ToastProvider>
            <MemoryRouter initialEntries={[url]}>
                <Routes>
                    <Route path="/legends/:legendId" element={<LegendDetails />} />
                    <Route path="/results/:matchId" element={<Scorecard />} />
                    <Route path="/teams/:teamId" element={<TeamDetails />} />
                    <Route path="/players/:playerId" element={<PlayerDetails />} />
                </Routes>
            </MemoryRouter>
        </ToastProvider>,
    )

const expectOnePageHeading = async (name) => {
    const heading = await screen.findByRole('heading', { level: 1, name })
    expect(screen.getAllByRole('heading', { level: 1 })).toEqual([heading])
}

afterEach(cleanup)

describe('detail pages with an error still have an h1', () => {
    it.each([
        ['/legends/Q615', "Couldn't load this legend"],
        ['/results/1', "Couldn't load football data"],
        ['/teams/81', "Couldn't load football data"],
        ['/players/1', "Couldn't load football data"],
    ])('%s when the API is down', async (url, name) => {
        renderAt(url)
        await expectOnePageHeading(name)
        expect(screen.getByText('Football data is unavailable right now.')).toBeTruthy()
    })

    it.each(['/results/abc', '/teams/abc', '/players/abc'])('%s, an invalid link', async (url) => {
        renderAt(url)
        await expectOnePageHeading("Couldn't load football data")
    })

    it('an unknown legend', async () => {
        vi.mocked(fetchLegend).mockRejectedValueOnce(Object.assign(new Error('Not found'), { status: 404 }))
        renderAt('/legends/Q1')
        await expectOnePageHeading('Legend not found')
    })

    it('a national team, which has no profile', async () => {
        vi.mocked(fetchTeam).mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { status: 403 }))
        renderAt('/teams/760')
        await expectOnePageHeading('Team profile not available')
    })
})
