// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import { fetchNews } from '../services/publicApi'
import { story } from '../test/news'
import News from './News'

const auth = vi.hoisted(() => ({ user: null }))
vi.mock('../context/useAuth', () => ({ useAuth: () => auth }))
vi.mock('../services/publicApi', () => ({ fetchNews: vi.fn() }))

const GUEST = { id: 81, name: 'Barça', yours: false }
const TRENDING = [{ name: 'Teo Marlasca', headlines: 9, topic: 'transfers' }, { name: 'Man City', headlines: 7, topic: 'match' }, { name: 'Iker Zubeldain', headlines: 2, topic: null }]
const ROWS = [story('Winger agrees a five-year deal', { topic: 'transfers' }), story('Late winner', { topic: 'match', clubs: [81] }), story('A quiet day'), story('Barça open a new stand', { clubs: [81] })]
const answer = (more) => ({ items: ROWS, more: false, club: GUEST, trending: TRENDING, ...more })

const Address = () => <output>{useLocation().search}</output>
const open = (url = '/news') =>
    render(
        <MemoryRouter initialEntries={[url]}>
            <News />
            <Address />
        </MemoryRouter>,
    )
const rows = async () => (await screen.findAllByRole('listitem')).filter((li) => li.querySelector('a')).map((li) => li.textContent.replace(' (opens in a new tab)', ''))
const filters = () => screen.getAllByRole('radio').map((r) => r.textContent)

beforeEach(() => {
    auth.user = null
    fetchNews.mockReset().mockResolvedValue(answer())
})

it('guests: the headlines with source, time and topic, each opening the article', async () => {
    open()
    expect(await rows()).toEqual(['Winger agrees a five-year dealESPN · 2 h agoTransfers', 'Late winnerESPN · 2 h agoMatch', 'A quiet dayESPN · 2 h ago', 'Barça open a new standESPN · 2 h ago'])
    const link = screen.getByRole('link', { name: /^Winger agrees/ })
    expect([link.getAttribute('href'), link.target, link.rel]).toEqual([ROWS[0].url, '_blank', 'noopener noreferrer'])
    expect(filters()).toEqual(['All', 'Barça', 'Transfers', 'Matches', 'Injuries'])
    expect(screen.getByText('Headlines open on the site that wrote them. FIFA-IQ doesn’t copy articles.')).toBeTruthy()
    expect(fetchNews.mock.calls[0].slice(0, 3)).toEqual(['all', undefined, 1])
    expect(document.title).toBe('News · FIFA-IQ')
})

it('a headline whose age isn’t known has only its source', async () => {
    fetchNews.mockResolvedValue(answer({ items: [ROWS[0], { ...ROWS[1], at: null }] }))
    open()
    expect(await rows()).toEqual(['Winger agrees a five-year dealESPN · 2 h agoTransfers', 'Late winnerESPNMatch'])
})

it('with a favourite club the filter and the label say "Your club"', async () => {
    auth.user = { favoriteClub: { id: 81 } }
    fetchNews.mockResolvedValue(answer({ club: { ...GUEST, yours: true } }))
    open()
    expect(filters()).toContain('Your club') // at once
    expect((await rows())[3]).toBe('Barça open a new standESPN · 2 h agoYour club')
    expect(fetchNews.mock.calls[0][1]).toBe(81)
})

it('a filter is in the address, and "Trending now" stays while it loads', async () => {
    open()
    await rows()
    fetchNews.mockReturnValue(new Promise(() => {}))
    fireEvent.click(screen.getByRole('radio', { name: 'Injuries' }))
    expect(screen.getByRole('status').textContent).toBe('?show=injuries')
    expect(fetchNews.mock.lastCall[0]).toBe('injuries')
    expect(screen.getByRole('region', { name: 'Trending now' })).toBeTruthy()
    expect(filters()).toContain('Barça')
    expect(screen.queryByText('A quiet day')).toBeNull()
})

it.each([
    ['?show=matches', 'matches'],
    ['?show=nonsense', 'all'],
])('an address with %s shows %s', async (query, show) => {
    open(`/news${query}`)
    await rows()
    expect(fetchNews.mock.calls[0][0]).toBe(show)
})

it('"Show more" adds the next page, and a headline that moved on isn’t there twice', async () => {
    fetchNews.mockImplementation(async (show, club, page) => (page === 1 ? answer({ more: true }) : { items: [ROWS[3], story('An older one')], more: false, club: GUEST }))
    open()
    expect(await rows()).toHaveLength(4)
    fetchNews.mockRejectedValueOnce(new Error('Failed to fetch'))
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Failed to fetch')
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    await screen.findByText('An older one')
    expect(await rows()).toHaveLength(5)
    expect(fetchNews.mock.lastCall[2]).toBe(2)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull()
})

it('a page that comes after the filter was changed is not added', async () => {
    let late
    fetchNews.mockImplementation((show, club, page) => (page === 2 ? new Promise((resolve) => (late = resolve)) : Promise.resolve(answer({ more: true }))))
    open()
    await rows()
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Transfers' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy())
    late({ items: [story('From the other filter')], more: false })
    await waitFor(() => expect(screen.queryByText('From the other filter')).toBeNull())
})

it('"Trending now" has the names and in how many headlines they are, and is left out without names', async () => {
    const { unmount } = open()
    await rows()
    const box = screen.getByRole('region', { name: 'Trending now' })
    expect(within(box).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['1Teo Marlascain 9 headlines · Transfers', '2Man Cityin 7 headlines · Matches', '3Iker Zubeldainin 2 headlines'])
    unmount()
    fetchNews.mockResolvedValue(answer({ trending: [] }))
    open()
    await rows()
    expect(screen.queryByText('Trending now')).toBeNull()
})

it.each([
    ['all', 'No football news right now'],
    ['club', 'No news about Barça right now'],
    ['transfers', 'No transfer news right now'],
    ['matches', 'No match news right now'],
    ['injuries', 'No injury news right now'],
])('nothing for %s: a friendly line', async (show, text) => {
    fetchNews.mockResolvedValue(answer({ items: [], trending: [] }))
    open(`/news?show=${show}`)
    expect(await screen.findByText(text)).toBeTruthy()
})

it('while News is off the page doesn’t exist, and another error can be tried again', async () => {
    fetchNews.mockRejectedValueOnce(Object.assign(new Error('News isn’t available.'), { status: 404 }))
    const { unmount } = open()
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeTruthy()
    expect(screen.queryByText(/^News/)).toBeNull()
    unmount()
    fetchNews.mockRejectedValueOnce(Object.assign(new Error('Down'), { status: 503 }))
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await rows()).toHaveLength(4)
})
