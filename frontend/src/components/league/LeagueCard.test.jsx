// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchLeaderboard, fetchLeagueFixtures, fetchLeagueMe } from '../../services/leagueApi'
import League from '../../pages/League'
import LeagueCard from './LeagueCard'

vi.mock('../tour/PageTour', () => ({ default: () => null }))
vi.mock('../../context/useAuth', () => ({ useAuth: () => ({ user: { fullName: 'Leo Sample' } }) }))
vi.mock('../../services/publicApi', () => ({ fetchStatus: vi.fn(async () => ({ demo: false })) }))
vi.mock('../../services/leagueApi', () => ({ fetchLeagueFixtures: vi.fn(), fetchLeaderboard: vi.fn(), fetchLeagueMe: vi.fn(), saveLeaguePick: vi.fn() }))

const NOW = new Date(2026, 11, 28, 12) // a Monday
const at = (days, hour = 21) => new Date(2026, 11, 28 + days, hour).toISOString()
const team = (id, name) => ({ id, name: `${name} FC`, short_name: name })
const fixture = (id, home, away, days, you = null) => ({
    match: { id, utc_date: at(days), status: 'scheduled', competition: { code: 'PD', name: 'La Liga' }, home_team: team(id * 10, home), away_team: team(id * 10 + 1, away) },
    you,
    model: null,
})
const PICK = { pick: 'home', score: null }
const row = (more) => ({ name: 'Someone', is_you: false, is_model: false, rank: null, points: 0, round_points: 0, graded: 0, picks: 0, points_per_pick: null, ...more })
const YOU = { name: 'Leo', is_you: true }
const others = (n, from = 0) => Array.from({ length: n }, (_, i) => row({ name: `Fan ${from + i}`, rank: from + i + 1, graded: 20, points: 40 - i }))

let fixtures
let board
let me
beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    fixtures = [fixture(1, 'Sevilla', 'Getafe', 1, PICK), fixture(2, 'Barça', 'Real Madrid', 5), fixture(3, 'Betis', 'Girona', 6)]
    board = { min_graded: 10, season_start: '2026-08-01', ranked: [...others(3), row({ ...YOU, rank: 4, points: 34, graded: 14, picks: 16, points_per_pick: 2.43 }), ...others(8, 4)], unranked: [] }
    me = { head_to_head: { matches: 14, you: 21, model: 17 }, last_round: { start: '2026-12-21', end: '2026-12-27', matches: [] } }
    vi.clearAllMocks()
    fetchLeagueFixtures.mockImplementation(async () => ({ fixtures, meta: {} }))
    fetchLeaderboard.mockImplementation(async () => board)
    fetchLeagueMe.mockImplementation(async () => me)
})
afterEach(() => vi.useRealTimers())

const page = (ready) => (
    <MemoryRouter>
        <Routes>
            <Route path="/" element={<LeagueCard ready={ready} />} />
            <Route path="/league" element={<League />} />
        </Routes>
    </MemoryRouter>
)
const card = () => screen.getByRole('region', { name: 'Fan vs AI League' })
const show = async () => {
    render(page(true))
    await waitFor(() => expect(card().querySelector('[data-loading]')).toBeNull())
    return card().textContent
}

describe('the league on the dashboard', () => {
    it('shows the rank, you against the model, and the next match without a pick', async () => {
        const text = await show()
        expect(text).toContain('4thof 12 · 34 points this season')
        expect(text).toContain('Points on the 14 matches you pickedYou21Model17')
        expect([...card().querySelectorAll('[style]')].map((b) => Math.round(parseFloat(b.style.width)))).toEqual([100, 81])
        expect(text).toMatch(/Next match without your pick.*Barça.*vs.*Real Madrid.*Kick-off Saturday/)
        expect(text).not.toContain('Sevilla')
        expect(screen.getByRole('link', { name: 'Open league' }).getAttribute('href')).toBe('/league')
    })

    it('"Make your pick" opens the league with that match selected', async () => {
        await show()
        fireEvent.click(screen.getByRole('link', { name: 'Make your pick' }))
        expect(await screen.findByLabelText('Real Madrid goals')).toBeTruthy()
        expect(document.querySelector('[aria-current="true"]').textContent).toMatch(/Barça vs .*Real Madrid/)
    })

    it('without a pick this season', async () => {
        board.ranked = others(3)
        me.head_to_head = { matches: 0, you: 0, model: 0 }
        const text = await show()
        expect(text).toContain('Can you beat the model?Pick results before kick-off: 3 points for the exact score, 1 for the right result.')
        expect(text).toContain('Make your pick')
        expect(text).not.toMatch(/points this season|of 3/)
    })

    it.each([
        [{ points: 11, graded: 7, picks: 8 }, 10, '11points this season3 more finished picks and you get a rank.7 of 10'],
        [{ points: 1, graded: 4, picks: 4 }, 5, '1point this season1 more finished pick and you get a rank.4 of 5'], // the server's minimum
        [{ points: 0, graded: 0, picks: 2 }, 10, '0points this season10 more finished picks and you get a rank.0 of 10'],
    ])('with too few finished picks for a rank', async (mine, min_graded, words) => {
        board = { ...board, min_graded, ranked: others(3), unranked: [row({ ...YOU, ...mine })] }
        expect(await show()).toContain(words)
    })

    it('with every open match picked, and with none open', async () => {
        fixtures = [fixture(1, 'Sevilla', 'Getafe', 1, PICK)]
        expect(await show()).toContain('You have picked every open matchNew ones come up to a week before kick-off.')
        expect(screen.queryByRole('link', { name: 'Make your pick' })).toBeNull()
    })

    it('with no open match at all', async () => {
        fixtures = []
        expect(await show()).toContain('No open matches right nowNew ones come up to a week before kick-off.')
    })

    it('for somebody who has hidden their name on the leaderboard: their own numbers, never the name', async () => {
        board.ranked[3].name = 'Anonymous fan'
        const text = await show()
        expect(text).toContain('4thof 12 · 34 points this season')
        expect(text).not.toContain('Anonymous')
    })

    it('without the comparison, if only that is missing', async () => {
        me.head_to_head = null
        const text = await show()
        expect(text).toContain('4th')
        expect(text).not.toContain('Points on the')
    })

    it.each([
        [0, 'today'],
        [1, 'tomorrow'],
        [6, 'Sunday'],
    ])('says the day of the kick-off, %i days from now', async (days, day) => {
        fixtures = [fixture(2, 'Barça', 'Real Madrid', days)]
        expect(await show()).toContain(`Kick-off ${day}`)
    })

    it('has the date, not the weekday of today, a week from now', async () => {
        fixtures = [fixture(2, 'Barça', 'Real Madrid', 7)]
        expect(await show()).toMatch(/Kick-off .*Jan/)
    })

    it('waits for the dashboard, and "Try again" asks only for what failed', async () => {
        const { rerender } = render(page(false))
        for (const ask of [fetchLeaderboard, fetchLeagueMe, fetchLeagueFixtures]) expect(ask).not.toHaveBeenCalled()
        fetchLeaderboard.mockRejectedValueOnce(new Error('503'))
        rerender(page(true))
        expect(await screen.findByText('The league can’t be loaded right now.')).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
        expect(await screen.findByText('4th')).toBeTruthy()
        expect([fetchLeaderboard, fetchLeagueMe, fetchLeagueFixtures].map((f) => f.mock.calls.length)).toEqual([2, 1, 1])
    })
})
