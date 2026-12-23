// @vitest-environment jsdom
import React from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/ToastContext'
import { fetchMatch, fetchMatchDetails, fetchPlayerPhotos } from '../services/footballApi'
import Scorecard from './Scorecard'

vi.mock('../components/tour/PageTour', () => ({ default: () => null })) // needs a signed-in user; tested on its own
vi.mock('../services/footballApi', () => ({
    fetchMatch: vi.fn(async () => ({
        match: {
            id: 7,
            status: 'finished',
            utc_date: '2026-06-30T02:30:00Z',
            stage: 'LAST_32',
            competition: { code: 'WC', name: 'FIFA World Cup', is_international: true },
            is_international: true,
            home_team: { id: 759, name: 'Germany', short_name: 'Germany', tla: 'GER' },
            away_team: { id: 761, name: 'Paraguay', short_name: 'Paraguay', tla: 'PAR' },
            score: {
                home: 1,
                away: 1,
                half_time: { home: 0, away: 1 },
                winner: 'draw',
                duration: 'PENALTY_SHOOTOUT',
                penalties: { home: 3, away: 4 },
                advanced: 'away',
            },
            referee: 'Jalal Jayed',
        },
        head_to_head: { summary: { matches: 0 }, matches: [] },
        meta: { unavailable: ['match_statistics'] },
    })),
    fetchMatchDetails: vi.fn(async () => ({ available: false, reason: 'not_found', events: [], lineups: null })),
    fetchPlayerPhotos: vi.fn(async () => ({ photos: { 7001: 'https://p/pedri.png' }, pending: 0 })),
}))

vi.mock('../services/askApi', () => ({
    fetchAskSuggestions: vi.fn(async () => ({ en: ['How did the match turn?'], bn: [] })),
    askMatch: vi.fn(),
}))

const player = (id, name, number) => ({ id, name, number, position: 'Midfielder' })
const ev = (minute, order, type, side, player, extra = {}) => ({
    minute,
    order,
    type,
    label: type,
    side,
    player,
    player_id: extra.player_id ?? null,
    assist: extra.assist ?? null,
    player_in: extra.player_in ?? null,
    player_in_id: extra.player_in_id ?? null,
})

const renderScorecard = () =>
    render(
        <ToastProvider>
            <MemoryRouter initialEntries={['/results/7']}>
                <Routes>
                    <Route path="/results/:matchId" element={<Scorecard />} />
                </Routes>
            </MemoryRouter>
        </ToastProvider>,
    )

describe('Scorecard', () => {
    it('shows a shootout as a draw with penalties and who went through', async () => {
        render(
            <ToastProvider>
                <MemoryRouter initialEntries={['/results/7']}>
                    <Routes>
                        <Route path="/results/:matchId" element={<Scorecard />} />
                    </Routes>
                </MemoryRouter>
            </ToastProvider>,
        )
        expect(await screen.findByText('Won on penalties')).toBeTruthy()
        expect(screen.getByText(/Pens 3–4/)).toBeTruthy()
        expect(screen.queryByText('Winner')).toBeNull()
        // Score excludes the shootout kicks (the provider reports 4–5).
        expect(screen.getByText((_, el) => el?.tagName === 'P' && /^1\s*–\s*1$/.test(el.textContent.trim()))).toBeTruthy()
    })

    it('shows scorers, a timeline and line-ups when match details are available', async () => {
        const base = await fetchMatch()
        fetchMatch.mockResolvedValueOnce({
            ...base,
            match: {
                ...base.match,
                is_international: false,
                competition: { code: 'PD', name: 'Primera Division' },
                home_team: { id: 81, name: 'FC Barcelona', short_name: 'Barça' },
                away_team: { id: 94, name: 'Villarreal CF', short_name: 'Villarreal' },
                score: { home: 2, away: 1, half_time: { home: 0, away: 1 }, winner: 'home', duration: 'REGULAR' },
            },
        })
        fetchMatchDetails.mockResolvedValueOnce({
            available: true,
            reason: null,
            events: [
                ev('7', 7, 'goal', 'away', 'Tani Oluwaseyi', { assist: 'Alberto Moleiro' }),
                ev('57', 57, 'goal', 'home', 'Gerard Martín', { player_id: 3, assist: 'Pedri' }),
                ev('62', 62, 'substitution', 'home', 'Pedri', { player_id: 8, player_in: 'Fermín López', player_in_id: 16 }),
                ev('75', 75, 'yellow_card', 'away', 'Pape Gueye'),
                ev('90+1', 90.01, 'goal', 'home', 'Fermín López', { player_id: 16 }),
            ],
            lineups: {
                home: {
                    formation: '4-3-3',
                    starting: [[player(1, 'Joan García', 1)], [player(3, 'Gerard Martín', 18)], [{ ...player(8, 'Pedri', 8), player_id: 7001 }]],
                    substitutes: [player(16, 'Fermín López', 16), { ...player(20, 'Dani Olmo', 20), player_id: 7002 }],
                },
                away: { formation: '4-4-2', starting: [[player(31, 'Luiz Júnior', 1)]], substitutes: [] },
            },
        })
        renderScorecard()

        const scorers = await screen.findByLabelText('Goal scorers')
        expect(within(scorers).getByText('Gerard Martín')).toBeTruthy()
        expect(within(scorers).getByText("90+1'")).toBeTruthy()

        const timeline = screen.getByRole('list', { name: 'Match events in time order' })
        expect(within(timeline).getByText(/Half-time · 0–1/)).toBeTruthy()
        expect(within(timeline).getByText('Assist: Pedri')).toBeTruthy()
        // running score: one copy beside the scorer, one under the minute on phones (CSS shows one)
        expect(within(timeline).getAllByText('2–1')).toHaveLength(2) // running score after the winner
        expect(within(timeline).getByText('Yellow card')).toBeTruthy()

        expect(screen.getByText('4-3-3')).toBeTruthy()
        expect(screen.getByRole('link', { name: 'Dani Olmo' }).getAttribute('href')).toBe('/players/7002?team=81')
        expect(screen.queryByRole('link', { name: 'Joan García' })).toBeNull() // not matched to a squad player
        const pitch = screen.getByLabelText('Pitch with both starting line-ups')
        await waitFor(() => expect(pitch.querySelector('img[src="https://p/pedri.png"]')).toBeTruthy())
        expect(fetchPlayerPhotos.mock.calls[0][0].map((p) => p.id)).toEqual([7001, 7002])
        expect(screen.getByLabelText('On at')).toBeTruthy() // Fermín came on at 62'
        expect(screen.queryByText(/line-ups aren’t available/)).toBeNull()
    })

    it('explains when match details are missing', async () => {
        renderScorecard()
        expect(await screen.findByText(/for this match aren’t available yet/)).toBeTruthy()
        expect(screen.getByText(/match statistics/)).toBeTruthy()
    })

    it('explains that club matches are not predicted', async () => {
        fetchMatch.mockResolvedValueOnce({
            match: {
                id: 7,
                status: 'scheduled',
                utc_date: '2026-12-13T20:00:00Z',
                competition: { code: 'PD', name: 'Primera Division', is_international: false },
                is_international: false,
                home_team: { id: 81, name: 'FC Barcelona', short_name: 'Barça', tla: 'FCB' },
                away_team: { id: 559, name: 'Sevilla FC', short_name: 'Sevilla', tla: 'SEV' },
                score: { home: null, away: null, winner: null },
            },
            head_to_head: { summary: { matches: 0 }, matches: [] },
            meta: {},
        })
        renderScorecard()
        expect(await screen.findByText(/picks club matches with a simpler club Elo rating/)).toBeTruthy()
        expect(screen.getByRole('link', { name: 'Match predictions' }).getAttribute('href')).toBe('/predict')
        expect(screen.getByRole('link', { name: 'Fan vs AI League' }).getAttribute('href')).toBe('/league')
        expect(screen.queryByRole('region', { name: 'Ask the match' })).toBeNull()
    })

    it('shows no club note on an international match', async () => {
        renderScorecard()
        expect(await screen.findByText('Won on penalties')).toBeTruthy()
        expect(screen.queryByText(/picks club matches with a simpler club Elo rating/)).toBeNull()
    })
    it('offers Ask the match on a finished match', async () => {
        renderScorecard()
        expect(await screen.findByRole('region', { name: 'Ask the match' })).toBeTruthy()
        expect(await screen.findByRole('button', { name: 'How did the match turn?' })).toBeTruthy()
    })
})
