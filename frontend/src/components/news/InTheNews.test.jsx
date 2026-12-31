// @vitest-environment jsdom
import React from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchHomeNews, fetchStatus } from '../../services/publicApi'
import { story } from '../../test/news'
import InTheNews from './InTheNews'

const auth = vi.hoisted(() => ({ user: null }))
vi.mock('../../context/useAuth', () => ({ useAuth: () => auth }))
vi.mock('../../services/publicApi', () => ({ fetchStatus: vi.fn(), fetchHomeNews: vi.fn() }))

const CLUB = { id: 81, name: 'Barça', yours: false, items: [story('Barça name their squad')] }
const NEWS = {
    match: [story('Late winner turns the derby around', {}, 1), story('Ten men hold on for a point'), story('Champions go five clear')],
    transfers: [story('Winger agrees a five-year deal'), story('Two clubs want the same striker')],
    injuries: [story('Captain out for three weeks')],
    club: CLUB,
    community: [{ room: 1, name: 'General', messages: 48 }, { room: 7, name: 'Barça', messages: 1 }],
}
const NONE = { match: [], transfers: [], injuries: [], club: { ...CLUB, items: [] }, community: [] }

const open = async (news = NEWS) => {
    if (news) fetchHomeNews.mockResolvedValue(news)
    const page = render(
        <MemoryRouter>
            <InTheNews />
        </MemoryRouter>,
    )
    await act(async () => {})
    return page.container
}
const section = () => screen.getByRole('region', { name: 'In the news' })
const tile = (name) => screen.getByRole('heading', { level: 3, name }).closest('article')
const tiles = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
/** What a keyboard and a screen reader can reach in a tile. */
const reachable = (name) => [...tile(name).querySelectorAll('li:not([inert]) > a')].map((a) => a.querySelector('span').textContent)
const wait = (ms) => act(async () => vi.advanceTimersByTime(ms))

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.stubGlobal('requestAnimationFrame', (run) => (run(), 1))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    auth.user = null
    fetchStatus.mockReset().mockResolvedValue({ demo: false, news: true })
    fetchHomeNews.mockReset()
})
afterEach(() => {
    vi.useRealTimers()
    delete window.matchMedia
})

describe('when there is a section', () => {
    it.each([
        ['switched off', () => fetchStatus.mockResolvedValue({ demo: false, news: false })],
        ['unknown, as the server is down', () => fetchStatus.mockRejectedValue(new Error('down'))],
    ])('%s: nothing at all, and the news is not even asked for', async (_, prepare) => {
        prepare()
        expect((await open(null)).innerHTML).toBe('')
        expect(fetchHomeNews).not.toHaveBeenCalled()
    })

    it('without any news, or if it can’t be loaded, there is no section', async () => {
        expect((await open(NONE)).innerHTML).toBe('')
        fetchHomeNews.mockRejectedValue(new Error('down'))
        expect((await open(null)).innerHTML).toBe('')
    })

    it('loads only when the reader comes near', async () => {
        let arrive
        vi.stubGlobal('IntersectionObserver', class {
            constructor(callback, options) {
                expect(options.rootMargin).toBe('600px')
                arrive = () => callback([{ isIntersecting: true }])
            }
            observe() {}
            disconnect() {}
        })
        await open()
        expect(fetchHomeNews).not.toHaveBeenCalled()
        await act(async () => arrive())
        expect(fetchHomeNews).toHaveBeenCalledOnce()
        expect(section()).toBeTruthy()
    })
})

describe('the tiles', () => {
    it('has five, with the source and the time at every headline, unchanged and in a new tab', async () => {
        await open()
        expect(tiles()).toEqual(['Match talk', 'Transfers', 'Barça', 'Injuries', 'Community'])
        const first = within(tile('Match talk')).getAllByRole('link')[0]
        expect(first.textContent).toBe('Late winner turns the derby aroundESPN · 1 h ago (opens in a new tab)')
        expect([first.getAttribute('href'), first.target, first.rel]).toEqual([NEWS.match[0].url, '_blank', 'noopener noreferrer'])
        for (const link of section().querySelectorAll('a[target=_blank]')) expect(link.textContent).toContain('ESPN · ')
        expect(screen.getAllByRole('link', { name: 'All news' })[0].getAttribute('href')).toBe('/news')
        expect(section().querySelector('img')).toBeNull()
    })

    it('a headline whose age isn’t known has only its source', async () => {
        await open({ ...NEWS, injuries: [{ ...NEWS.injuries[0], at: null }] })
        expect(within(tile('Injuries')).getByRole('link').textContent).toBe('Captain out for three weeksESPN (opens in a new tab)')
    })

    it('Community has only numbers, and leads to the room', async () => {
        await open()
        const links = [...tile('Community').querySelectorAll('a')]
        expect(links.map((a) => [a.textContent, a.getAttribute('href'), a.target])).toEqual([['48 messages in General todayCommunity', '/community/1', ''], ['1 message in Barça todayCommunity', '/community/7', '']])
    })

    it('a reader with a favourite club gets that one, as "Your club"', async () => {
        auth.user = { favoriteClub: { id: 65 } }
        await open({ ...NEWS, club: { ...CLUB, id: 65, name: 'Man City', yours: true } })
        expect(fetchHomeNews.mock.calls[0][0]).toBe(65)
        expect(tiles()).toContain('Your club')
    })

    it('empty tiles are left out, also the big one and an unknown club', async () => {
        await open({ ...NEWS, match: [], community: [], club: null })
        expect(tiles()).toEqual(['Transfers', 'Injuries'])
    })
})

describe('turning', () => {
    it('one headline after the other, each tile a little later, and only the visible one can be reached', async () => {
        await open()
        expect(reachable('Match talk')).toEqual(['Late winner turns the derby around'])
        await wait(7000)
        expect(reachable('Match talk')).toEqual(['Ten men hold on for a point'])
        expect(reachable('Transfers')).toEqual(['Winger agrees a five-year deal'])
        await wait(1400)
        expect(reachable('Transfers')).toEqual(['Two clubs want the same striker'])
        await wait(5600)
        expect(reachable('Match talk')).toEqual(['Champions go five clear'])
        await wait(7000)
        expect(reachable('Match talk')).toEqual(['Late winner turns the derby around'])
        expect(reachable('Injuries')).toEqual(['Captain out for three weeks'])
    })

    it('Pause stops all of them, and Play goes on', async () => {
        await open()
        fireEvent.click(screen.getByRole('button', { name: 'Pause the headlines' }))
        await wait(60_000)
        expect(reachable('Match talk')).toEqual(['Late winner turns the derby around'])
        const play = screen.getByRole('button', { name: 'Play the headlines' })
        expect(play.textContent).toBe('Play')
        fireEvent.click(play)
        await wait(7000)
        expect(reachable('Match talk')).toEqual(['Ten men hold on for a point'])
    })

    it.each([
        ['the mouse', () => fireEvent.pointerEnter(tile('Match talk'), { pointerType: 'mouse' }), () => fireEvent.pointerLeave(tile('Match talk'))],
        ['the focus', () => fireEvent.focus(tile('Match talk').querySelector('a')), () => fireEvent.blur(tile('Match talk').querySelector('a'))],
    ])('a tile waits while %s is on it, and the others go on', async (_, come, go) => {
        await open()
        come()
        await wait(9000)
        expect(reachable('Match talk')).toEqual(['Late winner turns the derby around'])
        expect(reachable('Transfers')).toEqual(['Two clubs want the same striker'])
        go()
        await wait(7000)
        expect(reachable('Match talk')).toEqual(['Ten men hold on for a point'])
    })

    it('with reduced motion nothing moves, and there is no Pause button', async () => {
        window.matchMedia = (query) => ({ matches: query.includes('reduce'), addEventListener() {}, removeEventListener() {} })
        await open()
        expect(screen.queryByRole('button')).toBeNull()
        await wait(60_000)
        expect(reachable('Match talk')).toEqual(['Late winner turns the derby around'])
    })

    it('with one headline per tile there is nothing to pause', async () => {
        await open({ ...NONE, injuries: NEWS.injuries })
        expect(screen.queryByRole('button')).toBeNull()
    })
})
