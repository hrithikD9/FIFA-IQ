// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import League from './League'

const status = vi.hoisted(() => ({ demo: false }))
vi.mock('../services/publicApi', () => ({ fetchStatus: vi.fn(async () => status) }))
vi.mock('../services/leagueApi', () => ({
    fetchLeagueFixtures: vi.fn(async () => ({ fixtures: [], meta: {} })),
    fetchLeaderboard: vi.fn(async () => ({ season_start: '2026-08-01', min_graded: 10, ranked: [], unranked: [] })),
    fetchLeagueMe: vi.fn(async () => ({
        you: null,
        head_to_head: { matches: 3, you: 5, model: 2 },
        last_round: { start: '2026-11-30', end: '2026-12-06', matches: [] },
    })),
    saveLeaguePick: vi.fn(),
}))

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

    it('says the leaderboard includes sample players in demo mode', async () => {
        status.demo = true
        renderLeague()
        expect(await screen.findByText('Leaderboard includes sample demo players.')).toBeTruthy()
        status.demo = false
    })
})
