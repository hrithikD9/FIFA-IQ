// @vitest-environment jsdom
import React from 'react'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../ToastContext'
import { FollowsContextObject } from '../../context/useFollows'
import { NotificationsContextObject } from '../../context/useNotifications'
import { WatchedMatchesContextObject } from '../../context/useWatchedMatches'
import { fetchMatch } from '../../services/footballApi'
import { fetchNotificationPrefs } from '../../services/notificationsApi'
import { claimToast, resetToastKeys, rowToastKeys } from '../../utils/toastKeys'
import LiveToasts from './LiveToasts'

vi.mock('../../services/footballApi', () => ({ fetchMatch: vi.fn() }))
vi.mock('../../services/notificationsApi', () => ({ fetchNotificationPrefs: vi.fn() }))

const BARCA = { id: 81, name: 'FC Barcelona', short_name: 'Barça' }
const MADRID = { id: 86, name: 'Real Madrid CF', short_name: 'Real Madrid' }
const live = (id, home, away, extra = {}) => ({
    id,
    status: 'live',
    is_international: false,
    competition: { name: 'Primera Division' },
    home_team: BARCA,
    away_team: MADRID,
    score: { home, away },
    ...extra,
})
const ok = (...matches) => ({ ok: true, matches })
const failed = { ok: false, matches: [] }

const removeWatched = vi.fn()
const chime = vi.fn()
const Harness = ({ poll, enabled = true, follows = [{ entity_type: 'club', entity_id: 81 }], watched = [] }) => (
    <FollowsContextObject.Provider value={{ follows }}>
        <NotificationsContextObject.Provider value={{ toasts: { enabled }, chime }}>
            <WatchedMatchesContextObject.Provider value={{ watched: watched.map((id) => ({ id })), remove: removeWatched }}>
                <LiveToasts poll={poll} />
            </WatchedMatchesContextObject.Provider>
        </NotificationsContextObject.Provider>
    </FollowsContextObject.Provider>
)

const setup = (props) => {
    const wrap = (p) => (
        <MemoryRouter initialEntries={['/dashboard']}>
            <ToastProvider>
                <Routes>
                    <Route path="/dashboard" element={<Harness {...p} />} />
                    <Route path="/results/:id" element={<p>scorecard page</p>} />
                </Routes>
            </ToastProvider>
        </MemoryRouter>
    )
    const view = render(wrap(props))
    // Each poll is a new object, as useLiveMatches gives.
    return { ...view, next: async (p) => act(async () => view.rerender(wrap(p))) }
}

const titles = () => [...document.querySelectorAll('[aria-live="polite"] .font-bold')].map((el) => el.textContent)

beforeEach(() => {
    vi.clearAllMocks()
    resetToastKeys()
    fetchNotificationPrefs.mockResolvedValue({ prefs: {} })
})

describe('LiveToasts', () => {
    it('takes the first poll as the baseline, then announces kick-off and goals', async () => {
        const { next } = setup({ poll: ok(live(1, 1, 0)) })
        await act(async () => {})
        expect(titles()).toEqual([]) // already playing when the page opened

        await next({ poll: ok(live(1, 1, 0), live(2, 0, 0, { home_team: MADRID, away_team: BARCA })) })
        expect(titles()).toEqual(['Kick-off: Real Madrid vs Barça'])

        await next({ poll: ok(live(1, 2, 0), live(2, 0, 0, { home_team: MADRID, away_team: BARCA })) })
        expect(titles()).toEqual(['Kick-off: Real Madrid vs Barça', 'Goal: Barça 2–0 Real Madrid'])
        expect(screen.getByText('Primera Division · scores are delayed on the free data tier')).toBeTruthy()
    })

    it('chimes for each toast shown: soft for kick-off, bright for goals and full time', async () => {
        fetchMatch.mockResolvedValueOnce({ match: { ...live(1, 2, 0), status: 'finished', score: { home: 2, away: 0, winner: 'home' } }, meta: {} })
        const { next } = setup({ poll: ok() })
        await next({ poll: ok(live(1, 0, 0)) })
        await next({ poll: ok(live(1, 1, 0)) })
        await next({ poll: ok() })
        expect(titles()).toEqual(['Kick-off: Barça vs Real Madrid', 'Goal: Barça 1–0 Real Madrid', 'FT: Barça 2–0 Real Madrid'])
        expect(chime.mock.calls).toEqual([['soft'], ['bright'], ['bright']])
    })

    it('does not chime when no toast is shown (Pop-up switch off)', async () => {
        const { next } = setup({ poll: ok(), enabled: false })
        await next({ poll: ok(live(1, 0, 0)), enabled: false })
        expect(titles()).toEqual([])
        expect(chime).not.toHaveBeenCalled()
    })

    it('says nothing when a score goes down, then announces the next goal', async () => {
        const { next } = setup({ poll: ok(live(1, 2, 0)) })
        await next({ poll: ok(live(1, 1, 0)) })
        expect(titles()).toEqual([])
        await next({ poll: ok(live(1, 2, 0)) })
        expect(titles()).toEqual(['Goal: Barça 2–0 Real Madrid'])
    })

    it('announces full time only when the match itself says it finished', async () => {
        fetchMatch.mockResolvedValueOnce({ match: live(1, 1, 0, { status: 'live' }), meta: {} }) // extra time: out of the feed
        const { next } = setup({ poll: ok(live(1, 1, 0)) })
        await next({ poll: ok() })
        expect(fetchMatch).toHaveBeenCalledWith(1)
        expect(titles()).toEqual([])

        fetchMatch.mockResolvedValueOnce({ match: { ...live(1, 2, 0), status: 'finished', score: { home: 2, away: 0, winner: 'home' } }, meta: {} })
        await next({ poll: ok() }) // still missing, so checked again
        expect(titles()).toEqual(['FT: Barça 2–0 Real Madrid'])
        expect(screen.getByText('Primera Division · Barça win')).toBeTruthy()
    })

    it('does not call a match finished when the check fails or is an old copy', async () => {
        fetchMatch.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ match: { ...live(1, 1, 0), status: 'finished' }, meta: { stale: true } })
        const { next } = setup({ poll: ok(live(1, 1, 0)) })
        await next({ poll: ok() })
        await next({ poll: ok() })
        expect(fetchMatch).toHaveBeenCalledTimes(2)
        expect(titles()).toEqual([])
    })

    it('keeps the baseline through a failed poll: no full time, no repeated kick-off', async () => {
        const { next } = setup({ poll: ok(live(1, 1, 0)) })
        await next({ poll: failed })
        expect(fetchMatch).not.toHaveBeenCalled()
        await next({ poll: ok(live(1, 1, 0)) })
        expect(titles()).toEqual([])
        await next({ poll: ok(live(1, 2, 0)) })
        expect(titles()).toEqual(['Goal: Barça 2–0 Real Madrid'])
    })

    it('shows an event once, whether the notification row or the live feed has it first', async () => {
        claimToast(rowToastKeys({ id: 50, kind: 'result', title: 'FT: Barça 2–0 Real Madrid', link: '/results/1' })) // the bell showed the row
        fetchMatch.mockResolvedValue({ match: { ...live(1, 2, 0), status: 'finished', score: { home: 2, away: 0, winner: 'home' } }, meta: {} })
        const { next } = setup({ poll: ok(live(1, 2, 0)) })
        await next({ poll: ok() })
        expect(titles()).toEqual([])
    })

    it('shows at most 3 toasts, newest kept, and a toast opens its match', async () => {
        const { next } = setup({ poll: ok(live(1, 0, 0)) })
        for (let goals = 1; goals <= 4; goals += 1) await next({ poll: ok(live(1, goals, 0)) })
        expect(titles()).toEqual(['Goal: Barça 2–0 Real Madrid', 'Goal: Barça 3–0 Real Madrid', 'Goal: Barça 4–0 Real Madrid'])

        await userEvent.click(screen.getByRole('button', { name: /Goal: Barça 4–0/ }))
        expect(await screen.findByText('scorecard page')).toBeTruthy()
        expect(titles()).toHaveLength(2)
        await userEvent.click(screen.getAllByRole('button', { name: 'Dismiss notification' })[0])
        expect(titles()).toEqual(['Goal: Barça 3–0 Real Madrid'])
    })

    it('shows nothing with the Pop-up switch off', async () => {
        const { next } = setup({ poll: ok(live(1, 0, 0)), enabled: false })
        await next({ poll: ok(live(1, 1, 0)), enabled: false })
        expect(titles()).toEqual([])
    })

    it('follows the notification types: goals and full time are "Results"', async () => {
        fetchNotificationPrefs.mockResolvedValue({ prefs: { result: false } })
        const { next } = setup({ poll: ok() })
        await act(async () => {})
        await next({ poll: ok(live(1, 0, 0)) })
        await next({ poll: ok(live(1, 1, 0)) })
        expect(titles()).toEqual(['Kick-off: Barça vs Real Madrid']) // match reminders still on
    })

    describe('matches watched with "Notify me"', () => {
        const ARSENAL = { id: 57, short_name: 'Arsenal' }
        const SPURS = { id: 73, short_name: 'Tottenham' }
        const derby = (h, a, extra = {}) => live(7, h, a, { home_team: ARSENAL, away_team: SPURS, competition: { name: 'Premier League' }, ...extra })
        const watching = { follows: [], watched: [7] }

        it('get kick-off and full time (score only), not goals, and leave the list at full time', async () => {
            fetchMatch.mockResolvedValue({ match: derby(2, 1, { status: 'finished', score: { home: 2, away: 1, winner: 'home' } }), meta: {} })
            const { next } = setup({ poll: ok(), ...watching })
            await next({ poll: ok(derby(0, 0)), ...watching })
            await next({ poll: ok(derby(1, 0)), ...watching })
            await next({ poll: ok(), ...watching })
            expect(titles()).toEqual(['Kick-off: Arsenal vs Tottenham', 'FT: Arsenal 2–1 Tottenham'])
            expect(screen.getByText('Premier League · live now (scores are delayed on the free data tier)')).toBeTruthy()
            expect(screen.queryByText(/Arsenal win/)).toBeNull() // the final score only
            expect(removeWatched).toHaveBeenCalledWith(7)
        })

        it('are announced once when the team is also followed', async () => {
            const both = { follows: [{ entity_type: 'club', entity_id: 57 }], watched: [7] }
            const { next } = setup({ poll: ok(), ...both })
            await next({ poll: ok(derby(0, 0)), ...both })
            expect(titles()).toEqual(['Kick-off: Arsenal vs Tottenham'])
        })

        it('do not depend on the notification types, but do on the Pop-up switch', async () => {
            fetchNotificationPrefs.mockResolvedValue({ prefs: { match_reminder: false, result: false } })
            const { next } = setup({ poll: ok(), ...watching })
            await act(async () => {})
            await next({ poll: ok(derby(0, 0)), ...watching })
            expect(titles()).toEqual(['Kick-off: Arsenal vs Tottenham'])

            resetToastKeys()
            const off = setup({ poll: ok(), ...watching, enabled: false })
            await off.next({ poll: ok(derby(0, 0)), ...watching, enabled: false })
            expect(titles()).toEqual(['Kick-off: Arsenal vs Tottenham']) // still just the first one
        })
    })
})
