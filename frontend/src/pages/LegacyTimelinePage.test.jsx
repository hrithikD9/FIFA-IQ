// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { fetchHistoryShowcase } from '../services/publicApi'
import FootballHistory from './LegacyTimelinePage'

const img = (name) => ({
    src: `https://upload.wikimedia.org/wikipedia/commons/${name}.jpg`,
    width: 960,
    height: 640,
    credit_url: `https://commons.wikimedia.org/wiki/File:${name}.jpg`,
})

const worldCups = {
    source: 'Test data',
    totals: { tournaments: 2, matches: 82, goals: 241, goals_per_match: 2.94, most_titles: [{ team: 'Uruguay', titles: 2 }] },
    tournaments: [
        { year: 1930, hosts: ['Uruguay'], champion: 'Uruguay', final: { home: 'Uruguay', away: 'Argentina', home_goals: 4, away_goals: 2 }, goals_per_match: 3.89 },
        { year: 1950, hosts: ['Brazil'], champion: 'Uruguay', final: null, goals_per_match: 4.0 },
    ],
}

const showcase = {
    milestones: [
        { year: 1863, title: 'The rules are written down', kind: 'rules', text: 'The FA is formed.', wiki_url: 'https://en.wikipedia.org/wiki/A', image: img('Tavern') },
        { year: 1930, title: 'The first World Cup', kind: 'world_cup', world_cup_year: 1930, text: 'Uruguay host.', wiki_url: 'https://en.wikipedia.org/wiki/B', image: null },
    ],
    balls: [{ year: 1970, name: 'Telstar', text: '32 panels.', wiki_url: 'https://en.wikipedia.org/wiki/C', image: img('Telstar') }],
    stadiums: [{ name: 'Estadio Centenario', city: 'Montevideo, Uruguay', text: 'The 1930 final.', wiki_url: 'https://en.wikipedia.org/wiki/D', image: img('Centenario') }],
    articles: [{ title: 'History of association football', url: 'https://en.wikipedia.org/wiki/E', extract: 'Football has a long history.' }],
    source: 'Wikipedia',
    images_ready: true,
}

vi.mock('../components/tour/PageTour', () => ({ default: () => null })) // needs a signed-in user; tested on its own
vi.mock('../services/publicApi', () => ({
    fetchWorldCups: vi.fn(async () => worldCups),
    fetchHistoryShowcase: vi.fn(async () => showcase),
}))

const renderPage = () =>
    render(
        <MemoryRouter>
            <FootballHistory />
        </MemoryRouter>,
    )

describe('Football history page', () => {
    it('shows the milestones, balls, stadiums and further reading', async () => {
        renderPage()
        expect(await screen.findByText('The rules are written down')).toBeTruthy()
        expect(screen.getByText('Telstar')).toBeTruthy()
        expect(screen.getAllByText('Estadio Centenario').length).toBeGreaterThan(0)
        const reading = screen.getByRole('link', { name: /History of association football/ })
        expect(reading.getAttribute('href')).toBe('https://en.wikipedia.org/wiki/E')
        // The hero uses the Centenario photo and credits it.
        expect(screen.getByRole('link', { name: /Photo: Estadio Centenario/ }).getAttribute('href')).toContain('commons.wikimedia.org')
        // World Cup numbers still show.
        expect(screen.getByText('Every World Cup')).toBeTruthy()
        expect(screen.getAllByRole('table').at(-1).textContent).toContain('Uruguay4–2Argentina')
    })

    it('still shows the World Cup numbers when the showcase fails', async () => {
        fetchHistoryShowcase.mockRejectedValueOnce(new Error('down'))
        renderPage()
        expect(await screen.findByText('Every World Cup')).toBeTruthy()
        expect(screen.queryByText('Telstar')).toBeNull()
    })
})
