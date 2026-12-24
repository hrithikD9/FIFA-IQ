// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import ResultRow from './ResultRow'

const match = {
    id: 99,
    status: 'finished',
    utc_date: '2026-11-25T17:45:00Z',
    competition: { name: 'UEFA Champions League' },
    home_team: { id: 1, name: 'Sabah FK', short_name: 'Sabah', tla: 'SAB' },
    away_team: { id: 81, name: 'FC Barcelona', short_name: 'Barça', tla: 'FCB' },
    score: { home: 1, away: 4, winner: 'away' },
}

const renderRow = (props) =>
    render(
        <MemoryRouter>
            <ResultRow match={match} {...props} />
        </MemoryRouter>,
    )

describe('ResultRow', () => {
    it('links to the scorecard and shows the score', () => {
        renderRow()
        expect(screen.getByRole('link').getAttribute('href')).toBe('/results/99')
        expect(screen.getByText('1 – 4')).toBeTruthy()
        expect(screen.getByText('FT')).toBeTruthy()
    })

    it('shows W/L from the perspective team', () => {
        renderRow({ perspectiveTeamId: 81 })
        expect(screen.getByText('W')).toBeTruthy()
    })

    it('puts the kick-off time above the teams in a compact row, but not a result', () => {
        const link = () => screen.getByRole('link').className
        const { unmount } = renderRow({ compact: true, match: { ...match, status: 'scheduled', score: {} } })
        expect(link()).toContain('flex-col')
        unmount()
        renderRow({ compact: true, perspectiveTeamId: 81 })
        expect(link()).not.toContain('flex-col')
    })

    it('shows TBD for undecided teams', () => {
        render(
            <MemoryRouter>
                <ResultRow match={{ ...match, status: 'scheduled', home_team: null, away_team: null, score: {} }} />
            </MemoryRouter>,
        )
        expect(screen.getAllByText('TBD').length).toBe(2)
    })
})
