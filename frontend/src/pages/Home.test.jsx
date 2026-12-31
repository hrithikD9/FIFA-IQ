// @vitest-environment jsdom
import React from 'react'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchHomeNews, fetchModelSummary } from '../services/publicApi'
import { story } from '../test/news'
import Home from './Home'

const auth = vi.hoisted(() => ({ isAuthenticated: false, user: null }))
vi.mock('../context/useAuth', () => ({ useAuth: () => auth }))
vi.mock('../components/home/OnThisDay', () => ({ default: () => null })) // tested on its own
vi.mock('../components/home/HighlightsCarousel', () => ({ default: () => null })) // tested on its own
vi.mock('../components/news/Tile', () => ({ default: ({ title }) => <p>{title}</p> })) // tested on its own
vi.mock('../services/publicApi', () => ({ fetchModelSummary: vi.fn(), fetchHomeHighlights: vi.fn(async () => ({})), fetchStatus: vi.fn(async () => ({ demo: false, news: true })), fetchHomeNews: vi.fn() }))

const semi = {
    title: 'World Cup semi-final',
    date: '2026-07-15',
    home_team: 'England',
    away_team: 'Argentina',
    prediction: { home: 0.239, draw: 0.2639, away: 0.4971 },
    pick: 'away',
    pick_score: { home: 0, away: 1 },
    result: { home: 1, away: 2 },
    points: 1,
    exact_points: 3,
}
const summary = {
    teams: 266,
    evaluation: { dataset_matches: 50123, metrics: { deep_learning: { accuracy: 0.663, brier: 0.488 }, uniform: { brier: 0.667 } } },
}
const HEADING = 'What the model said, and what happened'

const show = async (finished) => {
    fetchModelSummary.mockResolvedValue({ ...summary, ...(finished && { finished_example: finished }) })
    render(
        <MemoryRouter>
            <Home />
        </MemoryRouter>,
    )
    await screen.findByText('266')
    return screen.queryByRole('region', { name: HEADING })
}
const link = (name) => screen.getAllByRole('link', { name }).map((a) => a.getAttribute('href'))
const text = (el) => el.textContent.replace(/\s+/g, ' ')

beforeEach(() => {
    Object.assign(auth, { isAuthenticated: false, user: null })
    fetchHomeNews.mockReset().mockResolvedValue({ match: [], transfers: [], injuries: [], club: null, community: [] })
})

describe('Home', () => {
    it('signed out: one filled button, sign-in as a link, and the match leads to sign-up', async () => {
        await show(semi)
        expect(link('Get started free')).toEqual(['/signup'])
        expect(link('Sign in')).toEqual(['/login'])
        const [button, plain] = [screen.getByRole('link', { name: 'Get started free' }), screen.getByRole('link', { name: 'Sign in' })]
        expect(button.className).toMatch(/\bbg-fi-accent\b/)
        expect(plain.className).toMatch(/\bunderline\b/)
        expect(plain.className).not.toMatch(/\bbg-|\bborder/)
        expect(link(/^Pick against the model in the Fan vs AI League/)).toEqual(['/signup'])
        expect(screen.getByRole('link', { name: /^Pick against the model/ }).querySelector('.whitespace-nowrap').textContent).toBe('League →') // never the arrow alone on a line
    })

    it('signed in: the dashboard button, predicting as a link, and the match leads to the League', async () => {
        Object.assign(auth, { isAuthenticated: true, user: { isAdmin: false } })
        await show(semi)
        expect(link('Open your dashboard')).toEqual(['/dashboard', '/dashboard'])
        expect(link('Predict a match')).toEqual(['/predict'])
        expect(screen.getByRole('link', { name: 'Predict a match' }).className).toMatch(/\bunderline\b/)
        expect(link(/^Pick against the model in the Fan vs AI League/)).toEqual(['/league'])
    })

    it('shows the match, without icons', async () => {
        const section = await show(semi)
        expect(text(section)).toContain('World Cup semi-final, 15 July 2026. Predicted using only matches played before it.')
        const values = within(section).getAllByRole('definition').map((d) => d.textContent)
        expect(values).toEqual(['24%', '26%', '50%'])
        expect(within(section).getAllByRole('term').map((d) => d.textContent)).toEqual(['England', 'Draw', 'Argentina'])
        expect(within(section).getByRole('img', { name: 'England 24%, draw 26%, Argentina 50%' })).toBeTruthy()
        expect(text(section)).toContain('The model picked Argentina to win 1–0.')
        expect(within(section).getByText('1–2')).toBeTruthy()
        expect(text(section)).toContain('Worth 1 point. Right winner, wrong score. The exact score is worth 3.')
        expect(within(section).getByText('Worth 1 point.').className).toContain('text-fi-win')
        expect(section.querySelector('svg')).toBeNull()
    })

    it.each([
        ['the exact score', { result: { home: 0, away: 1 }, points: 3 }, 'Argentina to win 1–0.', 'Worth 3 points. Right winner, right score.', true],
        ['a wrong winner', { pick: 'home', pick_score: { home: 2, away: 0 }, points: 0 }, 'England to win 2–0.', 'Worth 0 points. Wrong winner. The exact score is worth 3.', false],
        ['a draw instead', { result: { home: 1, away: 1 }, points: 0 }, 'Argentina to win 1–0.', 'Worth 0 points. Wrong result. The exact score is worth 3.', false],
        ['a drawn pick', { pick: 'draw', pick_score: { home: 1, away: 1 }, result: { home: 0, away: 0 }, points: 1 }, 'a 1–1 draw.', 'Worth 1 point. Right result, wrong score. The exact score is worth 3.', true],
        ['other League rules', { points: 2, exact_points: 5 }, 'Argentina to win 1–0.', 'Worth 2 points. Right winner, wrong score. The exact score is worth 5.', true],
    ])('the sentences follow the data: %s', async (_, change, pick, points, won) => {
        const section = await show({ ...semi, ...change })
        expect(text(section)).toContain(`The model picked ${pick}`)
        const half = within(section).getByRole('heading', { name: 'Full time' }).parentElement
        expect(text(half.lastElementChild)).toBe(points)
        expect(half.querySelector('strong').className.includes('text-fi-win')).toBe(won)
    })

    it('has the news between what the model said and how it works', async () => {
        fetchHomeNews.mockResolvedValue({ match: [], transfers: [story('Winger agrees a deal')], injuries: [], club: null, community: [] })
        await show(semi)
        await screen.findByRole('region', { name: 'In the news' })
        const names = screen.getAllByRole('region').map((r) => (r.getAttribute('aria-label') ?? document.getElementById(r.getAttribute('aria-labelledby')).textContent).trim())
        expect(names).toEqual(['The model in numbers', HEADING, 'In the news', 'How the prediction works'])
    })

    it('without the match (an older backend, or the baseline model) the page is complete without that section', async () => {
        expect(await show()).toBeNull()
        expect(screen.queryByText(/Everything on one pitch|Pick against the model/)).toBeNull()
        const steps = within(screen.getByRole('region', { name: 'How the prediction works' })).getAllByRole('listitem')
        expect(steps.map((s) => s.firstChild.textContent)).toEqual(['Learn from history', 'Run the neural network', 'Check it honestly'])
        expect(steps.every((s) => !s.querySelector('svg') && !/^0\d/.test(s.textContent))).toBe(true)
        expect(screen.getByText('Follow the next match day with FIFA-IQ')).toBeTruthy()
    })
})
