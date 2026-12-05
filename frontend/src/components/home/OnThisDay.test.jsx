// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchOnThisDay } from '../../services/publicApi'
import OnThisDay from './OnThisDay'

const match = (over) => ({
    date: '1950-07-16',
    year: 1950,
    years_ago: 76,
    home: 'Brazil',
    away: 'Uruguay',
    home_goals: 1,
    away_goals: 2,
    tournament: 'FIFA World Cup',
    city: 'Rio de Janeiro',
    final: false,
    tags: ['Upset'],
    winner_chance: 0.13,
    summary: 'Uruguay beat Brazil 2–1 at the 1950 FIFA World Cup, in Rio de Janeiro.',
    ...over,
})

vi.mock('../../services/publicApi', () => ({
    fetchOnThisDay: vi.fn(async (md) => ({
        date: md,
        total: 100,
        first_year: 1922,
        matches:
            md === '07-16'
                ? [match(), match({ date: '2023-07-16', year: 2023, years_ago: 3, home: 'Mexico', away: 'Panama', home_goals: 1, away_goals: 0, tournament: 'Gold Cup', tags: ['Final'], winner_chance: 0.64 })]
                : [match({ date: '2014-07-17', year: 2014, years_ago: 12, home: 'Spain', away: 'Chile', tags: [], summary: 'Another day.' })],
        source: 'Test results',
    })),
}))

const renderCard = () =>
    render(
        <MemoryRouter>
            <OnThisDay />
        </MemoryRouter>,
    )

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 6, 16, 12))
})
afterEach(() => vi.useRealTimers())

describe('OnThisDay', () => {
    it("asks for the visitor's local date and leads with the most memorable match", async () => {
        renderCard()
        expect(await screen.findByText(/Uruguay beat Brazil 2–1/)).toBeTruthy()
        expect(fetchOnThisDay).toHaveBeenCalledWith('07-16', expect.anything())
        expect(screen.getByText('1950 · 76 years ago')).toBeTruthy()
        expect(screen.getByText('13%')).toBeTruthy() // the upset note
        expect(screen.getByText('Gold Cup')).toBeTruthy() // the rest of the list
        expect(screen.getByRole('link', { name: /Explore football history/ }).getAttribute('href')).toBe('/history')
    })

    it('browses to the next day and back to today', async () => {
        renderCard()
        await screen.findByText(/Uruguay beat Brazil/)
        fireEvent.click(screen.getByRole('button', { name: 'Next day' }))
        expect(await screen.findByText('Another day.')).toBeTruthy()
        expect(fetchOnThisDay).toHaveBeenLastCalledWith('07-17', expect.anything())
        fireEvent.click(screen.getByRole('button', { name: 'Today' }))
        expect(await screen.findByText(/Uruguay beat Brazil/)).toBeTruthy()
    })

    it('hides itself when the data cannot be loaded', async () => {
        fetchOnThisDay.mockRejectedValueOnce(new Error('down'))
        const { container } = renderCard()
        await vi.waitFor(() => expect(container.querySelector('section')).toBeNull())
    })
})
