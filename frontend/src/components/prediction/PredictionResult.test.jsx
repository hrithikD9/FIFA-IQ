// @vitest-environment jsdom
import React from 'react'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import PredictionResult, { PredictionSkeleton } from './PredictionResult'

const result = (overrides = {}) => ({
    home_team: 'Spain',
    away_team: 'Argentina',
    win_prob_home: 0.37,
    draw_prob: 0.29,
    win_prob_away: 0.34,
    neutral: true,
    match_type: 'world_cup',
    as_of: '2026-07-19',
    underdog_insight: 'Spain carry the higher rating.',
    factors: { elo_home: 2300, elo_away: 2274, ppg_home: 2.4, ppg_away: 3.0, meetings: 4, h2h_balance: 0.5, h2h_draw_rate: 0 },
    model: { name: 'Deep learning model (MLP)', version: 'dl-1.0', kind: 'deep-learning' },
    ...overrides,
})

const renderCard = (props = {}) =>
    render(
        <MemoryRouter>
            <PredictionResult result={result()} saveState={{ saving: false, saved: false, error: '' }} onSave={() => {}} {...props} />
        </MemoryRouter>,
    )

describe('PredictionResult', () => {
    it('highlights the most likely outcome and shows fair odds', () => {
        renderCard()
        const tile = screen.getByText('Spain win', { selector: 'span' }).closest('div.relative')
        expect(within(tile.parentElement).getByText('Most likely')).toBeTruthy()
        expect(screen.getByText('2.70')).toBeTruthy() // 1 / 0.37
        expect(screen.getByText('Too close to call')).toBeTruthy() // 37% vs 34%
    })

    it('calls a clear favourite when the gap is large', () => {
        renderCard({ result: result({ win_prob_home: 0.7, draw_prob: 0.2, win_prob_away: 0.1 }) })
        expect(screen.getByText('Clear favourite')).toBeTruthy()
    })

    it('explains the model inputs, including head-to-head counts', () => {
        renderCard()
        expect(screen.getByText('Why this prediction')).toBeTruthy()
        expect(screen.getByText('2300')).toBeTruthy()
        expect(screen.getByText('3.0')).toBeTruthy()
        // 4 meetings, balance +0.5, no draws -> 3 wins vs 1
        expect(screen.getByText('3 W')).toBeTruthy()
        expect(screen.getByText('1 W')).toBeTruthy()
    })

    it('hides the explanation for the baseline model', () => {
        renderCard({ result: result({ factors: null }) })
        expect(screen.queryByText('Why this prediction')).toBeNull()
    })

    it('saves, then links to the dashboard', async () => {
        const onSave = vi.fn()
        const { rerender } = renderCard({ onSave })
        await userEvent.click(screen.getByRole('button', { name: /save to my dashboard/i }))
        expect(onSave).toHaveBeenCalledOnce()
        rerender(
            <MemoryRouter>
                <PredictionResult result={result()} saveState={{ saving: false, saved: true, error: '' }} onSave={onSave} />
            </MemoryRouter>,
        )
        expect(screen.getByRole('link', { name: /view on your dashboard/i }).getAttribute('href')).toBe('/dashboard')
    })

    it('says a played fixture is graded on save', () => {
        renderCard({ fixture: { competition: 'FIFA World Cup', date: 'July 19, 2026', played: true } })
        expect(screen.getByText(/already played/i)).toBeTruthy()
    })

    it('has a busy skeleton', () => {
        render(<PredictionSkeleton />)
        expect(screen.getByLabelText('Computing prediction').getAttribute('aria-busy')).toBe('true')
    })
})
