// @vitest-environment jsdom
// The "News" tab on a club's page.
import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import { fetchTeam } from '../services/footballApi'
import { fetchClubNews, fetchStatus } from '../services/publicApi'
import { story } from '../test/news'
import TeamDetails from './TeamDetails'

vi.mock('../components/tour/PageTour', () => ({ default: () => null }))
vi.mock('../components/follows/FollowButton', () => ({ default: () => null }))
vi.mock('../components/football/AskTheClub', () => ({ default: () => null }))
vi.mock('../services/footballApi', () => ({ fetchTeam: vi.fn(), fetchTeamMatches: vi.fn(async () => ({ matches: [] })), fetchStandings: vi.fn() }))
vi.mock('../services/publicApi', () => ({ fetchStatus: vi.fn(), fetchClubNews: vi.fn() }))
vi.mock('../hooks/useMyClub', () => ({ useMyClub: () => ({ teamId: 81 }) }))
vi.mock('../hooks/usePlayerPhotos', () => ({ useSquadPhotos: () => ({}) }))

const BARCA = { id: 81, name: 'FC Barcelona', short_name: 'Barça', crest: 'https://crests.example.com/81.png', competitions: [], squad: [], is_national_team: false }
const LEAD = story('Barça name their squad', { topic: 'match', clubs: [81], summary: 'Everybody trained. "All are fit."' }, 1)
const open = (url = '/teams/81?tab=news') =>
    render(
        <MemoryRouter initialEntries={[url]}>
            <Routes>
                <Route path="/teams/:teamId" element={<TeamDetails />} />
            </Routes>
        </MemoryRouter>,
    )
const tabs = async () => (await screen.findAllByRole('radio')).map((r) => r.textContent)

beforeEach(() => {
    fetchTeam.mockReset().mockResolvedValue({ team: BARCA })
    fetchStatus.mockReset().mockResolvedValue({ demo: false, news: true })
    fetchClubNews.mockReset().mockResolvedValue({ items: [LEAD, story('Academy player gets his first call-up', { topic: 'team' }, 5)], more: false })
})

it('the first headline has its summary, the others are rows', async () => {
    open('/teams/81')
    fireEvent.click(await screen.findByRole('radio', { name: 'News' }))
    const [lead, row] = await screen.findAllByRole('link', { name: /ESPN/ })
    expect(lead.textContent).toBe('MatchBarça name their squadEverybody trained. "All are fit."ESPN · 1 h ago (opens in a new tab)')
    expect([lead.getAttribute('href'), lead.target]).toEqual([LEAD.url, '_blank'])
    expect(row.textContent).toBe('Academy player gets his first call-upESPN · 5 h agoTeam (opens in a new tab)')
    expect(screen.getByText(/FIFA-IQ doesn’t copy articles/)).toBeTruthy()
    expect(fetchClubNews.mock.calls[0].slice(0, 2)).toEqual([81, 1])
})

it('without a known age there is only the source, also at the first one', async () => {
    fetchClubNews.mockResolvedValue({ items: [LEAD, story('An old one')].map((s) => ({ ...s, at: null })), more: false })
    open()
    const links = await screen.findAllByRole('link', { name: /ESPN/ })
    expect(links.map((a) => a.textContent)).toEqual(['MatchBarça name their squadEverybody trained. "All are fit."ESPN (opens in a new tab)', 'An old oneESPN (opens in a new tab)'])
})

it('without news there is a friendly line, and an error can be tried again', async () => {
    fetchClubNews.mockRejectedValueOnce(new Error('Down'))
    fetchClubNews.mockResolvedValueOnce({ items: [], more: false })
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('No news about Barça right now')).toBeTruthy()
})

it.each([
    ['News is off', () => fetchStatus.mockResolvedValue({ demo: false, news: false })],
    ['it isn’t known', () => fetchStatus.mockRejectedValue(new Error('down'))],
    ['it is a national team', () => fetchTeam.mockResolvedValue({ team: { ...BARCA, is_national_team: true } })],
])('no tab if %s, and its address shows the overview', async (_, prepare) => {
    prepare()
    open()
    await screen.findByRole('radio', { name: 'Overview', checked: true })
    expect(await tabs()).toEqual(['Overview', 'Squad', 'Fixtures', 'Results'])
})
