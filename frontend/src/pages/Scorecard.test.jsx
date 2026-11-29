// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/ToastContext'
import Scorecard from './Scorecard'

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
        meta: { unavailable: ['lineups'] },
    })),
}))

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
})
