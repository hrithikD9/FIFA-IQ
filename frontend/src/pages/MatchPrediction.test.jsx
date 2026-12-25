// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import MatchPrediction, { ModelBadge } from './MatchPrediction'

const api = vi.hoisted(() => ({ computePrediction: vi.fn(), savePrediction: vi.fn() }))
vi.mock('../services/predictionApi', () => ({
    fetchModel: vi.fn(async () => ({ teams: ['Brazil', 'Spain'], team_info: {}, data_up_to: '2026-11-17', data_from: '1872-11-30' })),
    computePrediction: api.computePrediction,
    savePrediction: api.savePrediction,
    whatIfPrediction: vi.fn(),
    fetchModelCheck: vi.fn(() => new Promise(() => {})),
}))
vi.mock('../context/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))

const model = { name: 'Deep learning model (MLP)', kind: 'deep-learning', version: 'dl-1.0', description: 'Trained.' }

describe('ModelBadge', () => {
    it('shows how current the model data is', () => {
        render(<ModelBadge model={model} dataUpTo="2026-12-01" />)
        const expected = new Date('2026-12-01T12:00:00Z').toLocaleDateString(undefined, {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
        })
        expect(screen.getByText(`Model data up to ${expected}`)).toBeTruthy()
    })

    it('leaves the line out when the date is unknown', () => {
        render(<ModelBadge model={model} dataUpTo={null} />)
        expect(screen.queryByText(/Model data up to/)).toBeNull()
    })
})

const prediction = (kind) => ({
    home_team: 'Spain',
    away_team: 'Brazil',
    win_prob_home: 0.56,
    draw_prob: 0.27,
    win_prob_away: 0.17,
    underdog_insight: 'Spain carry the higher rating.',
    neutral: false,
    match_type: 'friendly',
    as_of: '2026-11-18',
    factors: null,
    model: { ...model, kind },
})

const predict = async (kind) => {
    api.computePrediction.mockResolvedValueOnce(prediction(kind))
    render(
        <MemoryRouter initialEntries={[{ pathname: '/predict', state: { home: 'Spain', away: 'Brazil' } }]}>
            <MatchPrediction />
        </MemoryRouter>,
    )
    fireEvent.click(await screen.findByRole('button', { name: /Predict outcome/ }))
}

describe('What if? on the prediction page', () => {
    it('appears under a deep-learning prediction', async () => {
        await predict('deep-learning')
        expect(await screen.findByRole('region', { name: 'What if? Hypothetical scenario' })).toBeTruthy()
    })

    it('is left out for the baseline formula, which has no inputs to change', async () => {
        await predict('baseline')
        await screen.findByText('Spain carry the higher rating.')
        expect(screen.queryByRole('region', { name: 'What if? Hypothetical scenario' })).toBeNull()
    })
})

describe('A save the server refuses', () => {
    it('shows its reason, and not "Saved"', async () => {
        const reason = "This match has kicked off, so the prediction you saved before kick-off can't be changed."
        api.savePrediction.mockRejectedValueOnce(new Error(reason))
        await predict('baseline')
        fireEvent.click(await screen.findByRole('button', { name: 'Save to my dashboard' }))
        expect(await screen.findByText(reason)).toBeTruthy()
        expect(screen.queryByText('Saved')).toBeNull()
    })
})
