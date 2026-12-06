// @vitest-environment jsdom
import React from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import LastRoundTable from './LastRoundTable'
import Leaderboard from './Leaderboard'
import PickCard from './PickCard'

const NOW = Date.parse('2026-12-08T12:00:00Z')
const match = (utcDate = '2026-12-10T20:00:00Z') => ({
    id: 1,
    utc_date: utcDate,
    status: 'scheduled',
    competition: { code: 'PD', name: 'Primera Division' },
    home_team: { id: 81, name: 'FC Barcelona', short_name: 'Barça' },
    away_team: { id: 559, name: 'Sevilla FC', short_name: 'Sevilla' },
})
const model = {
    pick: 'home',
    score: { home: 2, away: 0 },
    points: null,
    probabilities: { home: 0.62, draw: 0.23, away: 0.15 },
    explanation: 'Barça are rated 1720 on club Elo against 1540, plus home advantage: 62% to win, 23% for a draw.',
    model: 'club-elo-1',
}

describe('PickCard', () => {
    it("shows the model's pick and reason beside yours", () => {
        render(<PickCard fixture={{ match: match(), you: null, model }} onSave={vi.fn()} now={NOW} />)
        expect(screen.getByText('Barça win')).toBeTruthy()
        expect(screen.getByText(/rated 1720 on club Elo/)).toBeTruthy()
        expect(screen.getByText(/Home 62% · Draw 23% · Away 15%/)).toBeTruthy()
    })

    it('saves an exact score with the result that follows from it', async () => {
        const onSave = vi.fn(async () => {})
        render(<PickCard fixture={{ match: match(), you: null, model }} onSave={onSave} now={NOW} />)
        await userEvent.type(screen.getByLabelText('Barça goals'), '1')
        await userEvent.type(screen.getByLabelText('Sevilla goals'), '1')
        expect(screen.getByRole('radio', { name: 'Draw' }).getAttribute('aria-checked')).toBe('true')
        await userEvent.click(screen.getByRole('button', { name: 'Save pick' }))
        expect(onSave).toHaveBeenCalledWith({ matchId: 1, pick: 'draw', homeGoals: 1, awayGoals: 1 })
        expect(await screen.findByText('Saved')).toBeTruthy()
    })

    it('is locked once the match has kicked off', () => {
        render(<PickCard fixture={{ match: match('2026-12-08T11:00:00Z'), you: null, model }} onSave={vi.fn()} now={NOW} />)
        expect(screen.getByText('Picks locked')).toBeTruthy()
        expect(screen.getByRole('button', { name: 'Save pick' }).disabled).toBe(true)
        expect(screen.getByLabelText('Barça goals').disabled).toBe(true)
    })

    it("shows the server's reason when a save is refused", async () => {
        const onSave = vi.fn(async () => {
            throw new Error('Picks are locked: this match has kicked off.')
        })
        render(<PickCard fixture={{ match: match(), you: { pick: 'away', score: null, points: null }, model }} onSave={onSave} now={NOW} />)
        await userEvent.click(screen.getByRole('button', { name: 'Update pick' }))
        await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/locked/))
    })
})

describe('Leaderboard', () => {
    const entry = (name, points, extra = {}) => ({
        name, points, rank: 1, round_points: 0, exact: 0, correct: 0, graded: 0, picks: 3, is_you: false, is_model: false, ...extra,
    })

    it('highlights you and the FIFA-IQ model', () => {
        render(
            <Leaderboard
                entries={[entry('FIFA-IQ model', 9, { is_model: true }), entry('Ana', 7, { is_you: true, rank: 2 }), entry('Fan 1a2b', 1, { rank: 3 })]}
            />,
        )
        const rows = screen.getAllByRole('row').slice(1)
        expect(rows.map((r) => within(r).getAllByRole('cell')[1].textContent)).toEqual(['FIFA-IQ modelAI', 'AnaYou', 'Fan 1a2b'])
        expect(screen.getByTestId('row-you').className).toMatch(/bg-fi-accent/)
        expect(screen.getByTestId('row-model').className).toMatch(/bg-fi-opp/)
    })

    it('invites the first pick when empty', () => {
        render(<Leaderboard entries={[]} />)
        expect(screen.getByText('No picks yet')).toBeTruthy()
    })
})

describe('LastRoundTable', () => {
    it('shows the result with your pick and the model pick, and their points', () => {
        render(
            <LastRoundTable
                round={{
                    matches: [
                        {
                            external_match_id: 5,
                            home_team: 'FC Barcelona',
                            away_team: 'Sevilla FC',
                            result: { home: 2, away: 1 },
                            you: { pick: 'home', score: { home: 2, away: 1 }, points: 3 },
                            model: { pick: 'home', score: { home: 1, away: 0 }, points: 1 },
                        },
                    ],
                }}
            />,
        )
        const cells = within(screen.getAllByRole('row')[1]).getAllByRole('cell').map((c) => c.textContent)
        expect(cells).toEqual(['FC Barcelona vs Sevilla FC', '2–1', 'Home 2–13 pts', 'Home 1–01 pts'])
    })
})
