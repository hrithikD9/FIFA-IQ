// @vitest-environment jsdom
import React, { useLayoutEffect, useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/ToastContext'
import { LiveFeedContext } from '../context/useLiveFeed'
import { fetchMatch, fetchMatchDetails } from '../services/footballApi'
import Scorecard from './Scorecard'

vi.mock('../components/tour/PageTour', () => ({ default: () => null }))
vi.mock('../services/footballApi', () => ({ fetchMatch: vi.fn(), fetchMatchDetails: vi.fn(), fetchPlayerPhotos: vi.fn(async () => ({ photos: {}, pending: 0 })) }))
vi.mock('../services/askApi', () => ({ fetchAskSuggestions: vi.fn(async () => ({ en: [], bn: [] })), askMatch: vi.fn() }))
// Stands in for the comments: something half-written, and something open.
vi.mock('../components/comments/CommentsSection', () => ({
    default: function Comments() {
        const [open, setOpen] = useState(false)
        return (
            <>
                <textarea aria-label="Comment" />
                <button onClick={() => setOpen(true)}>{open ? 'Replies open' : 'Show replies'}</button>
            </>
        )
    },
}))

const START = Date.parse('2026-12-28T20:00:00Z')
const iso = (ms) => new Date(ms).toISOString()
const TEAMS = { home_team: { id: 81, name: 'FC Barcelona', short_name: 'Barça' }, away_team: { id: 86, name: 'Real Madrid CF', short_name: 'Real Madrid' } }
const NONE = { home: null, away: null }
const match = (status, home = null, away = null, more = {}) => ({
    id: 7, status, utc_date: iso(START), last_updated: iso(Date.now()), competition: { code: 'PD', name: 'La Liga' }, is_international: false, ...TEAMS,
    score: { home, away, half_time: NONE, winner: null }, ...more,
})
const answer = (m, meta = {}) => ({ match: m, head_to_head: { summary: { matches: 0 }, matches: [] }, meta: { fetched_at: iso(Date.now()), ...meta } })
const scorers = (...names) => ({ available: true, reason: null, lineups: null, events: names.map((player, i) => ({ minute: String(i + 5), order: i + 5, type: 'goal', side: 'home', player })) })
const NOT_STARTED = { available: false, reason: 'not_started', events: [], lineups: null }

let look // gives the page a new poll of the live feed
let go
const Shell = () => {
    const [poll, setPoll] = useState(null)
    const navigate = useNavigate()
    useLayoutEffect(() => {
        look = setPoll
        go = navigate
    }, [navigate])
    return (
        <LiveFeedContext.Provider value={poll}>
            <Routes>
                <Route path="/results/:matchId" element={<Scorecard />} />
            </Routes>
        </LiveFeedContext.Provider>
    )
}
const open = async () => {
    render(
        <ToastProvider>
            <MemoryRouter initialEntries={['/results/7']}>
                <Shell />
            </MemoryRouter>
        </ToastProvider>,
    )
    await act(async () => {})
}
/** The next poll, `seconds` later, with these matches in play. */
const poll = async (matches, { seconds = 60, ok = true, at } = {}) => {
    await act(async () => vi.advanceTimersByTime(seconds * 1000))
    const list = typeof matches === 'function' ? matches() : matches
    await act(async () => look({ ok, matches: list, at: at ?? iso(Date.now()) }))
}
const server = (make) => fetchMatch.mockImplementation(async () => (typeof make === 'function' ? make() : make))
const shownScore = () => document.querySelector('[data-tour="match-score"] p')?.textContent
const pill = () => document.querySelector('[data-tour="match-score"] span.rounded-full')?.textContent
const spoken = () => screen.getByRole('status').textContent
const calls = () => [fetchMatch.mock.calls.length, fetchMatchDetails.mock.calls.length]

beforeEach(() => {
    vi.useFakeTimers({ now: START - 5 * 60_000 })
    vi.clearAllMocks()
    fetchMatchDetails.mockResolvedValue(NOT_STARTED)
})
afterEach(() => {
    cleanup()
    vi.useRealTimers()
})

describe('the match page during a match', () => {
    it('goes from the countdown to the finished scorecard by itself, and leaves what someone is doing alone', async () => {
        const before = answer(match('scheduled'))
        server(before)
        await open()
        expect(document.title).toBe('Barça vs Real Madrid · FIFA-IQ')
        fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Half-writt' } })
        fireEvent.click(screen.getByText('Show replies'))
        const text = screen.getByLabelText('Comment')

        await poll([]) // nothing to know yet
        expect(calls()).toEqual([1, 0])

        // Kick-off. The backend's own copy of the match can be ten minutes old: it doesn't take the page back.
        await poll(() => [match('live', 0, 0)], { seconds: 300 })
        expect([shownScore(), pill(), spoken()]).toEqual(['0–0', 'Live', 'Live: Barça 0, Real Madrid 0'])
        expect(document.querySelector('[data-loading]')).toBeNull()
        expect(calls()[0]).toBe(2)

        server(() => answer(match('live', 0, 0)))
        fetchMatchDetails.mockImplementation(async () => scorers())
        await poll(() => [match('live', 0, 0)])

        // A goal, with its scorer.
        server(() => answer(match('live', 1, 0)))
        fetchMatchDetails.mockImplementation(async () => scorers('Pedri'))
        await poll(() => [match('live', 1, 0)])
        expect([shownScore(), spoken(), document.title]).toEqual(['1–0', 'Live: Barça 1, Real Madrid 0', 'Barça 1–0 Real Madrid · FIFA-IQ'])
        expect(screen.getByLabelText('Goal scorers').textContent).toContain('Pedri')

        // It is taken back.
        server(() => answer(match('live', 0, 0)))
        fetchMatchDetails.mockImplementation(async () => scorers())
        await poll(() => [match('live', 0, 0)])
        expect([shownScore(), spoken()]).toEqual(['0–0', 'Live: Barça 0, Real Madrid 0'])
        expect(screen.queryByLabelText('Goal scorers')).toBeNull()

        // Half-time, with its score.
        await poll(() => [match('halftime', 0, 0, { score: { home: 0, away: 0, half_time: { home: 0, away: 0 }, winner: null } })])
        expect([pill(), spoken()]).toEqual(['Half-time · HT 0–0', 'Half-time: Barça 0, Real Madrid 0'])

        // Full time: it leaves the feed, and the match itself says so.
        server(() => answer(match('finished', 2, 1, { score: { home: 2, away: 1, half_time: { home: 0, away: 0 }, winner: 'home' } })))
        await poll([])
        await act(async () => {})
        expect([shownScore(), pill(), document.title]).toEqual(['2–1', 'FT · HT 0–0', 'Barça 2–1 Real Madrid · FIFA-IQ'])
        expect(screen.getByText('Winner')).toBeTruthy()
        expect(screen.getByRole('region', { name: 'Ask the match' })).toBeTruthy()

        const [matches] = calls()
        await poll([])
        await poll([])
        expect(calls()[0]).toBe(matches) // it is over: nothing more to ask

        expect(screen.getByLabelText('Comment')).toBe(text)
        expect(text.value).toBe('Half-writt')
        expect(screen.getByText('Replies open')).toBeTruthy()
    })

    it('a failed look, or an old copy, changes nothing', async () => {
        server(() => answer(match('live', 1, 0)))
        fetchMatchDetails.mockResolvedValue(scorers('Pedri'))
        await open()
        const page = document.body.innerHTML
        await poll([], { ok: false })
        expect(calls()).toEqual([1, 1])

        // The feed doesn't have it any more, but nobody answers about the match.
        fetchMatch.mockRejectedValueOnce(new Error('offline'))
        await poll([])
        server(answer(match('live', 0, 0), { stale: true }))
        await poll([])
        expect(calls()).toEqual([3, 1])
        expect(document.body.innerHTML).toBe(page)
    })

    it('keeps the scorers if the other provider has reached its limit', async () => {
        server(() => answer(match('live', 1, 0)))
        fetchMatchDetails.mockResolvedValueOnce(scorers('Pedri'))
        await open()
        fetchMatchDetails.mockResolvedValue({ available: false, reason: 'daily_limit', events: [], lineups: null })
        await poll(() => [match('live', 2, 0)])
        expect(shownScore()).toBe('2–0')
        expect(screen.getByLabelText('Goal scorers').textContent).toContain('Pedri')
        expect(screen.queryByText(/Try again tomorrow/)).toBeNull()
    })

    it('never goes back to an older answer: one from before the goal that comes after it', async () => {
        server(answer(match('live', 0, 0)))
        await open()
        await poll(() => [match('live', 1, 0)])
        expect(shownScore()).toBe('1–0') // the match was loaded again, and still says 0–0
        expect(calls()[0]).toBe(2)
        await poll(() => [match('live', 1, 0)], { ok: false })
        expect(shownScore()).toBe('1–0')
        await poll(() => [match('live', 0, 0, { last_updated: iso(START - 9e6) })], { at: iso(START - 9e6) }) // a feed from long ago
        expect(shownScore()).toBe('1–0')
    })

    it('kicks off without a placeholder, and gets the line-ups as soon as the backend knows that the match is on', async () => {
        server(answer(match('scheduled')))
        await open()
        let come
        fetchMatchDetails.mockReturnValueOnce(new Promise((resolve) => (come = resolve)))
        await poll(() => [match('live', 0, 0)], { seconds: 360 })
        expect(calls()[1]).toBe(1)
        expect(document.querySelector('[data-loading]')).toBeNull()
        await act(async () => come(NOT_STARTED))
        await poll(() => [match('live', 0, 0)])
        expect(calls()[1]).toBe(2)
        fetchMatchDetails.mockResolvedValue(scorers())
        await poll(() => [match('live', 0, 0)])
        await poll(() => [match('live', 0, 0)])
        expect(calls()[1]).toBe(3)
    })

    it('asks for the scorers at most three times for a goal, minutes apart', async () => {
        server(() => answer(match('live', 0, 0)))
        fetchMatchDetails.mockImplementation(async () => scorers())
        await open()
        server(() => answer(match('live', 1, 0)))
        await poll(() => [match('live', 1, 0)])
        expect(calls()[1]).toBe(2)
        for (let i = 0; i < 20; i++) await poll(() => [match('live', 1, 0)])
        expect(calls()[1]).toBe(4)
        expect(calls()[0]).toBe(2) // and for the match itself once: the feed says the rest
    })

    it('someone who comes back after the match, with the page still open, sees the result', async () => {
        server(() => answer(match('scheduled')))
        await open()
        server(() => answer(match('finished', 0, 3)))
        await poll([], { seconds: 3 * 3600 })
        await act(async () => {})
        expect([shownScore(), pill()]).toEqual(['0–3', 'FT'])
    })

    it('says nothing on opening the page, and starts again for another match', async () => {
        server(() => answer(match('live', 1, 0)))
        await open()
        await poll(() => [match('live', 1, 0)])
        expect(spoken()).toBe('')
        await poll(() => [match('live', 2, 0)])
        expect(spoken()).toBe('Live: Barça 2, Real Madrid 0')

        let come
        fetchMatch.mockReturnValue(new Promise((resolve) => (come = resolve)))
        await act(async () => go('/results/8'))
        expect(document.title).toBe('FIFA-IQ') // not the old name
        expect(spoken()).toBe('')
        await act(async () => come(answer({ ...match('finished', 0, 0), id: 8 })))
        expect(document.title).toBe('Barça 0–0 Real Madrid · FIFA-IQ')
        expect(spoken()).toBe('')
    })
})

describe('Share', () => {
    const share = (name) => act(async () => fireEvent.click(screen.getByRole('button', { name })))
    const writeText = vi.fn(async () => {})
    beforeEach(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } }))
    afterEach(() => {
        delete navigator.share
        delete navigator.clipboard
    })

    it('copies the link where the browser has no share list', async () => {
        server(() => answer(match('live', 1, 0)))
        await open()
        await share('Copy link to this scorecard')
        expect(writeText).toHaveBeenCalledWith(window.location.href)
        expect(screen.getByText('Link copied')).toBeTruthy()
    })

    it('opens the phone’s own list, and closing it is not an error', async () => {
        navigator.share = vi.fn(async () => {})
        server(() => answer(match('live', 1, 0)))
        await open()
        await share('Share this scorecard')
        expect(navigator.share).toHaveBeenCalledWith({ title: 'Barça 1–0 Real Madrid', url: window.location.href })
        navigator.share.mockRejectedValueOnce(new DOMException('closed', 'AbortError'))
        await share('Share this scorecard')
        expect(writeText).not.toHaveBeenCalled()
        expect(screen.queryByText(/link/i, { selector: '[data-toast] *' })).toBeNull()
    })

    it('copies the link if the list can’t be opened', async () => {
        navigator.share = vi.fn(async () => Promise.reject(new DOMException('no', 'NotAllowedError')))
        server(() => answer(match('live', 1, 0)))
        await open()
        await share('Share this scorecard')
        expect(writeText).toHaveBeenCalledTimes(1)
    })
})
