// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import Fixtures from './Fixtures'

const match = (id, day, competition, isInternational, home, away) => ({
    id,
    status: 'scheduled',
    utc_date: `${day}T12:00:00Z`,
    competition: { ...competition, is_international: isInternational },
    is_international: isInternational,
    home_team: { id: id * 10, name: home, short_name: home, tla: home.slice(0, 3).toUpperCase() },
    away_team: { id: id * 10 + 1, name: away, short_name: away, tla: away.slice(0, 3).toUpperCase() },
    score: { home: null, away: null, winner: null },
})

const LALIGA = { code: 'PD', name: 'Primera Division', type: 'LEAGUE' }
const FRIENDLY = { code: 'FRI', name: 'Friendlies', type: 'CUP' }

vi.mock('../context/useAuth', () => ({ useAuth: () => ({ user: null }) }))
vi.mock('../services/footballApi', () => ({
    fetchCompetitions: vi.fn(async () => ({ competitions: [], featured_team_id: null })),
    fetchStandings: vi.fn(async () => ({ tables: [] })),
    fetchMatches: vi.fn(async ({ dateFrom }) => ({
        matches:
            dateFrom === '2026-12-09'
                ? [match(1, '2026-12-10', LALIGA, false, 'Barcelona', 'Sevilla'), match(2, '2026-12-10', FRIENDLY, true, 'Spain', 'France')]
                : [match(3, '2026-12-20', FRIENDLY, true, 'Brazil', 'Japan')],
        meta: {},
    })),
}))

const renderDay = (day) =>
    render(
        <MemoryRouter initialEntries={[`/fixtures?date=${day}`]}>
            <Fixtures />
        </MemoryRouter>,
    )

const NOTE = /picks club matches with a simpler club Elo rating/

describe('Fixtures club prediction note', () => {
    it('explains why club matches have no predictions', async () => {
        renderDay('2026-12-10')
        expect(await screen.findByText('Barcelona')).toBeTruthy()
        expect(screen.getByText(NOTE)).toBeTruthy()
        expect(screen.getByRole('link', { name: 'Match predictions' }).getAttribute('href')).toBe('/predict')
        expect(screen.getByRole('link', { name: 'Fan vs AI League' }).getAttribute('href')).toBe('/league')
    })

    it('stays out of the way when only international matches are listed', async () => {
        renderDay('2026-12-20')
        expect(await screen.findByText('Brazil')).toBeTruthy()
        expect(screen.queryByText(NOTE)).toBeNull()
    })
})
