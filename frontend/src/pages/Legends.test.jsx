// @vitest-environment jsdom
import React from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchLegend, fetchLegends } from '../services/publicApi'
import Legends from './Legends'

const credit = (file) => ({
    url: `https://upload.wikimedia.org/${file}.jpg`,
    author: `Author of ${file}`,
    licence: 'CC BY-SA 4.0',
    licence_url: 'https://creativecommons.org/licenses/by-sa/4.0',
    source: `https://commons.wikimedia.org/wiki/File:${file}.jpg`,
})

const messi = {
    id: 'Q615',
    goat: true,
    name: 'Lionel Messi',
    full_name: 'Lionel Andrés Messi',
    nation: 'Argentina',
    nation_code: 'ar',
    position_group: 'Forward',
    career: { first: 2004, last: null, present: true },
    bio: { en: { text: 'Lionel Messi is an Argentine footballer.', url: 'https://en.wikipedia.org/wiki/Lionel_Messi' }, bn: null },
    clubs: [
        { name: 'FC Barcelona C', first_team: false, crest: null },
        { name: 'FC Barcelona', first_team: true, crest: 'https://crests.football-data.org/81.svg' },
        { name: 'Inter Miami CF', first_team: true, crest: null },
    ],
    national_teams: [{ name: 'Argentina', senior: true, apps: 208 }],
    honours: [
        { team: 'Argentina', competition: 'FIFA World Cup', season: '2022', source: 'https://en.wikipedia.org/wiki/2022_FIFA_World_Cup', curated: true },
        { team: 'Barcelona', competition: 'La Liga', season: '2004–05', source: 'https://en.wikipedia.org/wiki/2004–05_La_Liga', curated: true },
    ],
    awards: [
        ...['2005', '2007', '2008', '2009', '2010'].map((y) => ({ name: 'Footballer of the Year of Argentina', year: Number(y), source: 'https://www.wikidata.org/wiki/Q615#P166' })),
        ...['2010', '2011', '2012'].map((y) => ({ name: 'FIFPro World XI', year: Number(y), source: 'https://www.wikidata.org/wiki/Q615#P166' })),
        ...['2011', '2012'].map((y) => ({ name: 'Team of the Year', year: Number(y), source: 'https://www.wikidata.org/wiki/Q615#P166' })),
        { name: 'Golden Boy', year: 2005, source: 'https://www.wikidata.org/wiki/Q615#P166' },
        { name: 'European Golden Shoe', year: 2010, source: 'https://www.wikidata.org/wiki/Q615#P166' },
        { name: "Ballon d'Or", year: 2009, source: 'https://www.wikidata.org/wiki/Q615#P166' },
    ],
    portrait: credit('Messi'),
    photos: [credit('Messi-2'), credit('Messi-3')],
}

const card = (id, name, nation, code, first, last, extra = {}) => ({
    id,
    name,
    nation,
    nation_code: code,
    position_group: 'Forward',
    career: { first, last, present: false },
    portrait: null,
    ...extra,
})

const filters = {
    decades: [1950, 1960, 2000],
    continents: ['Europe', 'South America'],
    nations: [
        { name: 'Spain', code: 'es', continent: 'Europe' },
        { name: 'Uruguay', code: 'uy', continent: 'South America' },
    ],
    positions: ['Goalkeeper', 'Defender', 'Midfielder', 'Forward'],
}

const page = (n, items, total = 14) => ({ page: n, page_size: 12, total, has_more: n * 12 < total, items, filters })
const firstPage = [
    card('Q12897', 'Pelé', 'Brazil', 'br', 1956, 1977, { portrait: credit('Pele') }),
    card('Q26517', 'Luis Suárez', 'Uruguay', 'uy', 2005, null, { career: { first: 2005, last: null, present: true } }),
    card('Q270367', 'Luis Suárez', 'Spain', 'es', 1953, 1973),
    ...Array.from({ length: 9 }, (_, i) => card(`Q${900 + i}`, `Legend ${i}`, 'Italy', 'it', 1960, 1970)),
]

vi.mock('../components/tour/PageTour', () => ({ default: () => null })) // needs a signed-in user; tested on its own
vi.mock('../services/publicApi', () => ({ fetchLegends: vi.fn(), fetchLegend: vi.fn() }))

const renderPage = (url = '/legends') =>
    render(
        <MemoryRouter initialEntries={[url]}>
            <Routes>
                <Route path="/legends" element={<Legends />} />
            </Routes>
        </MemoryRouter>,
    )

beforeEach(() => {
    vi.mocked(fetchLegend).mockReset().mockResolvedValue(messi)
    vi.mocked(fetchLegends)
        .mockReset()
        .mockImplementation(async (f, n) => (n === 2 ? page(2, [card('Q13', 'Legend 13', 'Hungary', 'hu', 1945, 1956), card('Q14', 'Legend 14', 'Hungary', 'hu', 1950, 1966)]) : page(1, firstPage)))
})

describe('Legends page', () => {
    it('shows the GOAT card with credited portrait, Wikipedia bio, crests, flag, achievements and photos', async () => {
        renderPage()
        expect(screen.getByRole('heading', { level: 1, name: 'GOAT and Legends' })).toBeTruthy()
        const hero = (await screen.findByRole('heading', { name: 'Lionel Andrés Messi' })).closest('.rounded-2xl')
        const h = within(hero)
        expect(h.getByText('Greatest Footballer Of All-Time')).toBeTruthy()
        expect(h.getByRole('img', { name: 'Portrait of Lionel Messi' }).getAttribute('src')).toBe('https://upload.wikimedia.org/Messi.jpg')
        expect(h.getByRole('link', { name: 'Author of Messi' }).getAttribute('href')).toBe('https://commons.wikimedia.org/wiki/File:Messi.jpg')
        expect(h.getByText('Lionel Messi is an Argentine footballer.')).toBeTruthy()
        expect(h.getByRole('link', { name: 'Wikipedia' }).getAttribute('href')).toBe('https://en.wikipedia.org/wiki/Lionel_Messi')
        expect(h.getByRole('link', { name: 'CC BY-SA' })).toBeTruthy()

        const clubs = within(h.getByRole('list', { name: 'Clubs' }))
        expect(clubs.queryByText('FC Barcelona C')).toBeNull() // youth side left out
        expect(clubs.getByText('FC Barcelona').parentElement.querySelector('img').getAttribute('src')).toBe('https://crests.football-data.org/81.svg')
        expect(clubs.getByText('Inter Miami CF').parentElement.querySelector('img')).toBeNull() // generic crest, our own SVG
        expect(clubs.getByText('Argentina').parentElement.querySelector('img').getAttribute('src')).toBe('https://flagcdn.com/ar.svg')

        expect(h.getByText('FIFA World Cup')).toBeTruthy()
        expect(h.getByText('Argentina: 2022')).toBeTruthy()
        // Four award slots: the ball and boot awards first, then the most won.
        expect(h.getAllByText(/^(Ballon d'Or|European Golden Shoe|Footballer of the Year of Argentina|FIFPro World XI|Team of the Year|Golden Boy)$/).map((e) => e.textContent.replace(/×\d+$/, ''))).toEqual([
            "Ballon d'Or", 'European Golden Shoe', 'Footballer of the Year of Argentina', 'FIFPro World XI',
        ])
        expect(h.getByRole('link', { name: /All 15 achievements, with sources/ }).getAttribute('href')).toBe('/legends/Q615#achievements')

        const reel = within(h.getByRole('region', { name: 'Photos of Lionel Messi' }))
        expect(reel.getAllByRole('img')).toHaveLength(2)
        expect(reel.getByRole('link', { name: 'Author of Messi-2' })).toBeTruthy()
        expect(reel.getAllByRole('img')[0].getAttribute('loading')).toBe('lazy')
    })

    it('hides the photo reel when there are no licensed photos', async () => {
        vi.mocked(fetchLegend).mockResolvedValue({ ...messi, photos: [] })
        renderPage()
        await screen.findByRole('heading', { name: 'Lionel Andrés Messi' })
        expect(screen.queryByRole('region', { name: 'Photos of Lionel Messi' })).toBeNull()
    })

    it('shows each card with flag and career span, so two legends with one name differ', async () => {
        renderPage()
        const suarez = await screen.findAllByRole('heading', { name: 'Luis Suárez' })
        const [uruguayan, spaniard] = suarez.map((el) => within(el.closest('a')))
        expect(uruguayan.getByText('Uruguay')).toBeTruthy()
        expect(uruguayan.getByText('2005–present')).toBeTruthy()
        expect(uruguayan.getByRole('img', { name: 'Luis Suárez: no licensed photo' }).textContent).toBe('LS')
        expect(spaniard.getByText('Spain')).toBeTruthy()
        expect(spaniard.getByText('1953–1973')).toBeTruthy()
        const pele = within(screen.getByRole('heading', { name: 'Pelé' }).closest('a'))
        expect(pele.getByText('Photo: Author of Pele, CC BY-SA 4.0')).toBeTruthy()
        expect(screen.getByRole('heading', { name: 'Pelé' }).closest('a').getAttribute('href')).toBe('/legends/Q12897')
    })

    it('"See more" loads the next 12', async () => {
        const user = userEvent.setup()
        renderPage()
        await screen.findByText('Showing 12 of 14 legends')
        await user.click(screen.getByRole('button', { name: 'See more' }))
        await screen.findByText('Showing 14 of 14 legends')
        expect(screen.getByRole('heading', { name: 'Legend 14' })).toBeTruthy()
        expect(vi.mocked(fetchLegends).mock.calls.at(-1)[1]).toBe(2)
        expect(screen.queryByRole('button', { name: 'See more' })).toBeNull()
    })

    it('filters by era, region, nation and position, and hides the GOAT card while filtering', async () => {
        const user = userEvent.setup()
        renderPage()
        await screen.findByRole('heading', { name: 'Lionel Andrés Messi' })
        await user.click(within(screen.getByRole('radiogroup', { name: 'Era' })).getByRole('radio', { name: '1950s' }))
        await waitFor(() => expect(vi.mocked(fetchLegends).mock.calls.at(-1)[0]).toMatchObject({ era: '1950' }))
        expect(screen.queryByRole('heading', { name: 'Lionel Andrés Messi' })).toBeNull()
        expect(screen.getByRole('heading', { name: 'Legends found' })).toBeTruthy()

        await user.click(within(screen.getByRole('radiogroup', { name: 'Region' })).getByRole('radio', { name: 'Europe' }))
        const nation = screen.getByRole('combobox')
        expect(within(nation).queryByRole('option', { name: 'Uruguay' })).toBeNull() // only nations in the region
        await user.selectOptions(nation, 'es')
        await user.click(within(screen.getByRole('radiogroup', { name: 'Position' })).getByRole('radio', { name: 'Midfielder' }))
        await waitFor(() =>
            expect(vi.mocked(fetchLegends).mock.calls.at(-1)[0]).toEqual({ q: '', era: '1950', continent: 'Europe', nation: 'es', position: 'Midfielder' }),
        )

        await user.click(screen.getByRole('button', { name: 'Clear search and filters' }))
        await screen.findByRole('heading', { name: 'Lionel Andrés Messi' })
    })

    it('searches by name, nation or club as you type', async () => {
        const user = userEvent.setup()
        renderPage()
        await user.type(screen.getByRole('searchbox', { name: 'Search legends by name, nation or club' }), 'ajax')
        await waitFor(() => expect(vi.mocked(fetchLegends).mock.calls.at(-1)[0]).toMatchObject({ q: 'ajax' }))
        expect(vi.mocked(fetchLegends).mock.calls.filter((c) => c[0].q === 'a')).toHaveLength(0) // waits for a pause
    })

    it('says so when nothing matches, keeping the search from the address', async () => {
        vi.mocked(fetchLegends).mockResolvedValue(page(1, [], 0))
        renderPage('/legends?q=zzz')
        expect(await screen.findByText('No legends match')).toBeTruthy()
        expect(screen.getByRole('searchbox').value).toBe('zzz')
    })

    it('shows an error with a retry when the list cannot load', async () => {
        vi.mocked(fetchLegends).mockRejectedValue(new Error('Legends aren’t available right now.'))
        renderPage()
        expect(await screen.findByText("Couldn't load the legends")).toBeTruthy()
        expect(screen.getByRole('button', { name: /Try again/ })).toBeTruthy()
    })
})
