// @vitest-environment jsdom
import React from 'react'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../services/api'
import { fetchLegend } from '../services/publicApi'
import LegendDetails from './LegendDetails'

vi.mock('../components/tour/PageTour', () => ({ default: () => null })) // needs a signed-in user; tested on its own
vi.mock('../services/publicApi', () => ({ fetchLegend: vi.fn() }))

const photo = (file) => ({
    url: `https://upload.wikimedia.org/${file}.jpg`,
    author: 'Ana',
    licence: 'CC0',
    licence_url: null,
    source: `https://commons.wikimedia.org/wiki/File:${file}.jpg`,
    caption: `${file} in 1990`,
})

const matthaus = {
    id: 'Q39444',
    goat: false,
    name: 'Lothar Matthäus',
    full_name: 'Lothar Herbert Matthäus',
    nicknames: [],
    birth: { date: '1961-03-21', year: 1961, place: 'Erlangen' },
    death: null,
    citizenship: ['Germany'],
    height_cm: null,
    positions: ['midfielder', 'sweeper'],
    position_group: 'Midfielder',
    nation: 'Germany',
    nation_code: 'de',
    career: { first: 1979, last: 2000, present: false },
    comebacks: [{ club: '1. FC Herzogenaurach', start: 2018, end: 2018, source: 'https://en.wikipedia.org/wiki/Lothar_Matth%C3%A4us' }],
    honours_url: 'https://en.wikipedia.org/wiki/Lothar_Matth%C3%A4us#Honours',
    bio: {
        en: { text: 'Lothar Matthäus is a German former player.', url: 'https://en.wikipedia.org/wiki/Lothar_Matth%C3%A4us' },
        bn: { text: 'লোথার মাথেউস', url: 'https://bn.wikipedia.org/wiki/x' },
    },
    clubs: [
        { name: 'Borussia Mönchengladbach', start: 1979, end: 1984, apps: 162, goals: 36, first_team: true },
        { name: 'FC Bayern Munich', start: 1984, end: null, apps: null, goals: null, first_team: true },
        { name: 'Herzogenaurach Youth', start: 1970, end: 1979, apps: null, goals: null, first_team: false },
    ],
    national_teams: [
        { name: 'Germany national under-21 football team', start: 1979, end: 1980, apps: 3, goals: 0, senior: false },
        { name: 'Germany', start: 1980, end: 2000, apps: 150, goals: 23, senior: true },
    ],
    honours: [],
    awards: [
        { name: "Ballon d'Or", year: 1990, source: 'https://www.wikidata.org/wiki/Q39444#P166' },
        { name: 'FIFA World Player of the Year', year: null, source: 'https://www.wikidata.org/wiki/Q39444#P166' },
    ],
    portrait: null,
    photos: [photo('Matthaus-1')],
    sources: [
        { label: 'Wikidata', url: 'https://www.wikidata.org/wiki/Q39444', licence: 'CC0' },
        { label: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Lothar_Matth%C3%A4us', licence: 'CC BY-SA 4.0' },
    ],
}

const messiHonours = [
    { team: 'Barcelona', competition: 'La Liga', season: '2004–05', source: 'https://en.wikipedia.org/wiki/2004%E2%80%9305_La_Liga', curated: true },
    { team: 'Barcelona', competition: 'La Liga', season: '2005–06', source: 'https://en.wikipedia.org/wiki/2005%E2%80%9306_La_Liga', curated: true },
]

const renderAt = (url) =>
    render(
        <MemoryRouter initialEntries={[url]}>
            <Routes>
                <Route path="/legends/:legendId" element={<LegendDetails />} />
            </Routes>
        </MemoryRouter>,
    )

const section = (name) => within(screen.getByRole('region', { name }))

beforeEach(() => {
    vi.mocked(fetchLegend).mockReset().mockResolvedValue(matthaus)
})

describe('Legend detail page', () => {
    it('shows personal info, and "Not available" for what is missing', async () => {
        renderAt('/legends/Q39444')
        expect(await screen.findByRole('heading', { level: 1, name: 'Lothar Matthäus' })).toBeTruthy()
        expect(vi.mocked(fetchLegend).mock.calls[0][0]).toBe('Q39444')
        const info = section('Personal info')
        expect(info.getByText('21 March 1961, Erlangen')).toBeTruthy()
        expect(info.getByText('midfielder, sweeper')).toBeTruthy() // Wikidata's own terms
        expect(within(info.getByText('Height').parentElement).getByText('Not available')).toBeTruthy()
        expect(within(info.getByText('Nicknames').parentElement).getByText('Not available')).toBeTruthy()
        expect(info.queryByText('Died')).toBeNull()
        expect(screen.getByRole('img', { name: 'Lothar Matthäus: no licensed photo' })).toBeTruthy()
    })

    it('shows the club career with its span and the comeback, sourced', async () => {
        renderAt('/legends/Q39444')
        const clubs = await screen.findByRole('region', { name: 'Club career' })
        const c = within(clubs)
        expect(c.getByText('1979–2000')).toBeTruthy()
        expect(c.getByText('Borussia Mönchengladbach')).toBeTruthy()
        expect(c.getByText('youth or reserve side')).toBeTruthy()
        expect(c.getAllByText('Not available').length).toBeGreaterThan(0) // missing apps, read out
        const comeback = c.getByText(/Comeback: 1\. FC Herzogenaurach, 2018/)
        expect(within(comeback).getByRole('link', { name: '(Wikipedia)' }).getAttribute('href')).toBe('https://en.wikipedia.org/wiki/Lothar_Matth%C3%A4us')
        const intl = section('International career')
        expect(intl.getAllByRole('row')[1].textContent).toContain('Germany') // senior team first
        expect(intl.getByText('150')).toBeTruthy()
    })

    it('without hand-checked honours links Wikipedia, and lists awards from Wikidata', async () => {
        renderAt('/legends/Q39444')
        const a = within(await screen.findByRole('region', { name: 'Achievements' }))
        expect(a.getByRole('link', { name: 'Honours section on Wikipedia' }).getAttribute('href')).toBe(matthaus.honours_url)
        expect(a.getByText("Ballon d'Or")).toBeTruthy()
        expect(a.getByText('Year not available')).toBeTruthy()
        expect(a.getByRole('link', { name: 'Wikidata' }).getAttribute('href')).toBe('https://www.wikidata.org/wiki/Q39444#P166')
    })

    it("shows the GOAT's hand-checked honours, each season linked to its source", async () => {
        vi.mocked(fetchLegend).mockResolvedValue({ ...matthaus, id: 'Q615', goat: true, name: 'Lionel Messi', honours: messiHonours })
        renderAt('/legends/Q615#achievements')
        expect(await screen.findByText('GOAT: Greatest Footballer Of All-Time')).toBeTruthy()
        const a = section('Achievements')
        expect(a.getByText('Hand-checked against Wikipedia; every season links to its source.')).toBeTruthy()
        expect(a.getByRole('link', { name: '2004–05' }).getAttribute('href')).toBe(messiHonours[0].source)
        expect(a.getByRole('link', { name: '2005–06' }).getAttribute('href')).toBe(messiHonours[1].source)
    })

    it('credits every Wikipedia text and every photo', async () => {
        renderAt('/legends/Q39444')
        const bio = within(await screen.findByRole('region', { name: 'Biography' }))
        expect(bio.getByRole('link', { name: 'Wikipedia' }).getAttribute('href')).toBe(matthaus.bio.en.url)
        expect(bio.getByRole('link', { name: 'Bengali Wikipedia' }).getAttribute('href')).toBe(matthaus.bio.bn.url)
        expect(bio.getAllByRole('link', { name: 'CC BY-SA' })).toHaveLength(2)
        expect(bio.getByText('লোথার মাথেউস').closest('[lang]').getAttribute('lang')).toBe('bn')
        const photos = section('Photos')
        expect(photos.getByRole('img', { name: 'Matthaus-1 in 1990' })).toBeTruthy()
        expect(photos.getByRole('link', { name: 'Ana' }).getAttribute('href')).toBe('https://commons.wikimedia.org/wiki/File:Matthaus-1.jpg')
        expect(photos.getByText(/CC0/)).toBeTruthy()
        expect(section('Sources').getByRole('link', { name: /Wikidata/ }).getAttribute('href')).toBe('https://www.wikidata.org/wiki/Q39444')
    })

    it('says when there are no licensed photos', async () => {
        vi.mocked(fetchLegend).mockResolvedValue({ ...matthaus, photos: [] })
        renderAt('/legends/Q39444')
        expect(await screen.findByText('No freely licensed photos found.')).toBeTruthy()
    })

    it('shows "Legend not found" for an unknown legend', async () => {
        vi.mocked(fetchLegend).mockRejectedValue(new ApiError('Legend not found', 404))
        renderAt('/legends/Q404')
        expect(await screen.findByText('Legend not found')).toBeTruthy()
        expect(screen.getByRole('link', { name: 'All legends' }).getAttribute('href')).toBe('/legends')
    })
})
