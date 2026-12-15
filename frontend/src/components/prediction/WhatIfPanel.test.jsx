// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import WhatIfPanel from './WhatIfPanel'

const api = vi.hoisted(() => ({ whatIfPrediction: vi.fn() }))
vi.mock('../../services/predictionApi', () => ({ whatIfPrediction: api.whatIfPrediction }))

const BASE = { homeTeam: 'Spain', awayTeam: 'Brazil', neutral: false, matchType: 'friendly', kickoffUtc: null, asOf: '2026-11-18' }

const RESULT = {
    home_team: 'Spain',
    away_team: 'Brazil',
    hypothetical: true,
    base: { home: 0.5616, draw: 0.267, away: 0.1714 },
    what_if: { home: 0.4561, draw: 0.3084, away: 0.2355 },
    changes: [{ field: 'venue', label: 'Venue', from: 'Spain at home', to: 'Neutral venue' }],
    explanation: 'Spain carry the higher rating (2326 vs 2076 Elo).',
    as_of: '2026-11-18',
}

const renderPanel = () => render(<WhatIfPanel base={BASE} dataFrom="1872-11-30" dataUpTo="2026-11-17" />)
const runButton = () => screen.getByRole('button', { name: /Run scenario/ })

beforeEach(() => {
    api.whatIfPrediction.mockReset()
    api.whatIfPrediction.mockResolvedValue(RESULT)
})

describe('What if? panel', () => {
    it('is labelled hypothetical and runs only after an input changes', () => {
        renderPanel()
        expect(screen.getByText('Hypothetical scenario')).toBeTruthy()
        expect(runButton().disabled).toBe(true)
        fireEvent.click(screen.getByRole('radio', { name: 'World Cup' }))
        expect(runButton().disabled).toBe(false)
    })

    it('fills the controls from a preset and sends only what changed', async () => {
        renderPanel()
        fireEvent.click(screen.getByRole('button', { name: 'Play at a neutral venue' }))
        expect(screen.getByRole('radio', { name: 'Neutral' }).getAttribute('aria-checked')).toBe('true')
        expect(api.whatIfPrediction).not.toHaveBeenCalled() // presets only fill the controls
        fireEvent.click(runButton())
        await screen.findByText('Model prediction')
        expect(api.whatIfPrediction).toHaveBeenCalledWith({ ...BASE, overrides: { venue: 'neutral' } })
    })

    it('shows both predictions summing to 100, the changes, one sentence and the not-a-forecast note', async () => {
        renderPanel()
        fireEvent.click(screen.getByRole('button', { name: 'Play at a neutral venue' }))
        fireEvent.click(runButton())
        await screen.findByText('Model prediction')
        const bars = screen.getAllByRole('img')
        expect(bars.map((b) => b.getAttribute('aria-label'))).toEqual([
            'Spain 56%, draw 27%, Brazil 17%',
            'Spain 46%, draw 31%, Brazil 23%',
        ])
        for (const bar of bars) {
            const sum = bar.getAttribute('aria-label').match(/\d+(?=%)/g).map(Number).reduce((a, b) => a + b, 0)
            expect(sum).toBe(100)
        }
        expect(within(screen.getByRole('list', { name: 'Changed inputs' })).getByText('Venue: Spain at home → Neutral venue')).toBeTruthy()
        expect(screen.getByText(RESULT.explanation)).toBeTruthy()
        expect(screen.getByText(/It is not a forecast of what would really happen\./)).toBeTruthy()
        expect(screen.queryByRole('button', { name: /Save/ })).toBeNull()
    })

    it('sends a hypothetical rating change and last year form preset', async () => {
        renderPanel()
        fireEvent.change(screen.getByLabelText(/Brazil rating change/), { target: { value: '50' } })
        expect(screen.getAllByText('+50 Elo').length).toBeGreaterThan(0)
        fireEvent.click(screen.getByRole('button', { name: "Last year's form" }))
        expect(screen.getByLabelText('Form date').value).toBe('2025-11-18')
        expect(screen.getByLabelText('Form date').getAttribute('max')).toBe('2026-11-17')
        fireEvent.click(runButton())
        await screen.findByText('Model prediction')
        expect(api.whatIfPrediction.mock.calls[0][0].overrides).toEqual({ form_date: '2025-11-18' }) // the preset starts from the real inputs
    })

    it('resets the controls and clears the result', async () => {
        renderPanel()
        fireEvent.click(screen.getByRole('button', { name: 'Make it a World Cup match' }))
        fireEvent.click(runButton())
        await screen.findByText('Model prediction')
        fireEvent.click(screen.getByRole('button', { name: /Reset/ }))
        expect(screen.queryByText('Model prediction')).toBeNull()
        expect(screen.getByRole('radio', { name: 'Friendly' }).getAttribute('aria-checked')).toBe('true')
        expect(runButton().disabled).toBe(true)
    })

    it('shows a friendly error with a retry', async () => {
        api.whatIfPrediction.mockRejectedValueOnce(new Error('Too many scenarios in a minute. Wait a moment and try again.'))
        renderPanel()
        fireEvent.click(screen.getByRole('button', { name: 'Make it a World Cup match' }))
        fireEvent.click(runButton())
        expect(await screen.findByText('Too many scenarios in a minute. Wait a moment and try again.')).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
        expect(await screen.findByText('Model prediction')).toBeTruthy()
        expect(api.whatIfPrediction).toHaveBeenCalledTimes(2)
    })
})
