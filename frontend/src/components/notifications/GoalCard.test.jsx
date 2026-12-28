// @vitest-environment jsdom
import React from 'react'
import { readFileSync } from 'node:fs'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContextObject } from '../../context/useAuth'
import { FollowsContextObject } from '../../context/useFollows'
import { NotificationsProvider } from '../../context/NotificationsContext'
import { fetchNotifications } from '../../services/notificationsApi'
import { closeTour, openTour } from '../../utils/tourGate'
import { resetToastKeys } from '../../utils/toastKeys'
import { ToastProvider } from '../ToastContext'
import LiveToasts from './LiveToasts'

vi.mock('../../services/footballApi', () => ({ fetchMatch: vi.fn() }))
vi.mock('../../services/notificationsApi', () => ({ fetchNotifications: vi.fn(), markNotificationsRead: vi.fn(), fetchNotificationPrefs: vi.fn(async () => ({ prefs: {} })) }))

const team = (name) => ({ name, crest: `https://crests/${name}.png` })
/** A row as the live watcher writes it. */
const goal = (id, h, a, scored = 'home', { home = 'Barça', away = 'Real Madrid', match = 1 } = {}) => ({
    id,
    user_id: 'u1',
    kind: 'goal',
    title: `GOAL! ${home} ${h}–${a} ${away}`,
    body: `${scored === 'both' ? 'Both teams' : scored === 'home' ? home : away} scored · La Liga`,
    link: `/results/${match}`,
    image: null,
    data: { match_id: match, home: team(home), away: team(away), score: [h, a], scored, competition: 'La Liga' },
    created_at: new Date().toISOString(),
    read_at: null,
})
const live = (h, a) => ({
    ok: true,
    matches: [{ id: 1, status: 'live', competition: { name: 'La Liga' }, home_team: { id: 81, short_name: 'Barça' }, away_team: { id: 86, short_name: 'Real Madrid' }, score: { home: h, away: a } }],
})

let send // a row arrives by Realtime
const supabase = {
    channel: () => {
        const ch = { on: (_, __, cb) => ((send = (row) => act(() => cb({ new: row }))), ch), subscribe: () => ch }
        return ch
    },
    removeChannel: () => {},
}
const tree = (poll = null) => (
    <MemoryRouter initialEntries={['/dashboard']}>
        <ToastProvider>
            <AuthContextObject.Provider value={{ supabase, user: { id: 'u1' } }}>
                <FollowsContextObject.Provider value={{ follows: [{ entity_type: 'club', entity_id: 81 }] }}>
                    <NotificationsProvider>
                        <LiveToasts poll={poll} />
                        <Routes>
                            <Route path="/dashboard" element={null} />
                            <Route path="/results/1" element={<p>the match</p>} />
                        </Routes>
                    </NotificationsProvider>
                </FollowsContextObject.Provider>
            </AuthContextObject.Provider>
        </ToastProvider>
    </MemoryRouter>
)
const start = async (poll) => {
    const view = render(tree(poll))
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    return (next) => act(async () => view.rerender(tree(next)))
}
const cards = () => [...document.querySelectorAll('.fi-goal')].map((el) => el.closest('[data-toast]'))
const said = () => cards().map((card) => card.querySelector('.sr-only').textContent)
const plain = () => [...document.querySelectorAll('[data-toast] .font-bold.block')].map((el) => el.textContent)

beforeEach(() => {
    vi.clearAllMocks()
    resetToastKeys()
    Object.defineProperty(window, 'localStorage', { value: { getItem: () => null, setItem() {} }, configurable: true })
    fetchNotifications.mockResolvedValue({ notifications: [], unread: 0 })
})
afterEach(() => {
    closeTour()
    vi.useRealTimers()
})

describe('the goal card', () => {
    it('shows both teams, the score with the scoring side bright, the competition and who scored', async () => {
        await start()
        send(goal(5, 2, 1))
        const [card] = cards()
        expect(within(card).getByText('Barça').className).toContain('text-fi-strong')
        expect(within(card).getByText('Real Madrid').className).toContain('text-fi-muted')
        expect(within(card).getByText('2').className).toContain('text-fi-strong')
        expect(within(card).getByText('1').className).toContain('text-fi-muted')
        expect([...card.querySelectorAll('img')].map((img) => img.src)).toEqual(['https://crests/Bar%C3%A7a.png', 'https://crests/Real%20Madrid.png'])
        expect(within(card).getByText('La Liga · Barça scored')).toBeTruthy()
        expect(plain()).toEqual([])
    })

    it('says it to a screen reader in one sentence, without the picture', async () => {
        await start()
        send(goal(5, 2, 1))
        expect(said()).toEqual(['Goal. Barça 2, Real Madrid 1. Barça scored.'])
        const [card] = cards()
        const read = [...card.querySelectorAll('*')].filter((el) => !el.closest('[aria-hidden="true"]') && !el.children.length && el.textContent).map((el) => el.textContent)
        expect(read).toEqual(['Goal. Barça 2, Real Madrid 1. Barça scored.', 'Open match'])
        expect(card.closest('[aria-live="polite"]')).toBeTruthy()
    })

    it('both sides are bright if both scored since the last look', async () => {
        await start()
        send(goal(5, 2, 2, 'both'))
        expect(said()).toEqual(['Goal. Barça 2, Real Madrid 2. Both teams scored.'])
        expect(cards()[0].querySelectorAll('.text-fi-strong')).toHaveLength(4)
    })

    it('works with the keyboard: open the match, or close it', async () => {
        await start()
        send(goal(5, 1, 0))
        send(goal(6, 2, 0))
        await userEvent.tab()
        expect(document.activeElement.textContent).toBe('Open match')
        await userEvent.tab()
        expect(document.activeElement.getAttribute('aria-label')).toBe('Dismiss notification')
        await userEvent.keyboard('{Enter}')
        expect(said()).toEqual(['Goal. Barça 2, Real Madrid 0. Barça scored.'])
        await userEvent.tab()
        await userEvent.keyboard('{Enter}')
        expect(await screen.findByText('the match')).toBeTruthy()
        expect(cards()).toEqual([])
    })

    it('goes after the time of other toasts, and stays while it is hovered', async () => {
        await start()
        vi.useFakeTimers()
        send(goal(5, 1, 0))
        act(() => vi.advanceTimersByTime(5_900))
        expect(cards()).toHaveLength(1)
        act(() => cards()[0].dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
        act(() => vi.advanceTimersByTime(20_000))
        expect(cards()).toHaveLength(1)
        act(() => cards()[0].dispatchEvent(new MouseEvent('mouseout', { bubbles: true })))
        act(() => vi.advanceTimersByTime(6_100))
        expect(cards()).toHaveLength(0)
    })

    it('at most two at once: the next goals are ordinary toasts, and three toasts in all', async () => {
        await start()
        send(goal(5, 1, 0))
        send(goal(6, 0, 1, 'away', { home: 'Arsenal', away: 'Spurs', match: 2 }))
        send(goal(7, 3, 0, 'home', { home: 'Inter', away: 'Milan', match: 3 }))
        expect(said()).toEqual(['Goal. Barça 1, Real Madrid 0. Barça scored.', 'Goal. Arsenal 0, Spurs 1. Spurs scored.'])
        expect(plain()).toEqual(['GOAL! Inter 3–0 Milan'])
        expect(screen.getByText('Inter scored · La Liga')).toBeTruthy()
        send(goal(8, 4, 0, 'home', { home: 'Inter', away: 'Milan', match: 3 }))
        expect(document.querySelectorAll('[data-toast]')).toHaveLength(3)
        expect(cards().length).toBeLessThanOrEqual(2)
    })

    it('on a phone one, so that the page stays visible', async () => {
        vi.stubGlobal('matchMedia', (query) => ({ matches: query === '(max-width: 639px)' }))
        await start()
        send(goal(5, 1, 0))
        send(goal(6, 0, 1, 'away', { home: 'Arsenal', away: 'Spurs', match: 2 }))
        expect([said(), plain()]).toEqual([['Goal. Barça 1, Real Madrid 0. Barça scored.'], ['GOAL! Arsenal 0–1 Spurs']])
        vi.unstubAllGlobals()
    })

    it('one that became an ordinary toast doesn’t turn into a card when there is room', async () => {
        await start()
        for (const [id, h] of [[5, 1], [6, 2], [7, 3]]) send(goal(id, h, 0))
        await userEvent.click(within(cards()[0]).getByRole('button', { name: 'Dismiss notification' }))
        expect([cards().length, plain()]).toEqual([1, ['GOAL! Barça 3–0 Real Madrid']])
    })

    it('waits while a tour is open', async () => {
        await start()
        openTour()
        send(goal(5, 1, 0))
        expect(cards()).toEqual([])
        act(() => closeTour())
        expect(cards()).toHaveLength(1)
    })

    it('a crest that doesn’t load becomes the club’s letters', async () => {
        await start()
        send(goal(5, 1, 0))
        act(() => cards()[0].querySelector('img').dispatchEvent(new Event('error')))
        expect(cards()[0].querySelectorAll('img')).toHaveLength(1)
    })

    it('is an ordinary toast if the notification says too little', async () => {
        await start()
        send({ ...goal(5, 1, 0), data: {} })
        expect([cards(), plain()]).toEqual([[], ['GOAL! Barça 1–0 Real Madrid']])
    })

    it('with reduced motion the ball is simply in the net', () => {
        const css = readFileSync('src/index.css', 'utf8')
        const [, reduced] = css.split('@media (prefers-reduced-motion: reduce) {')
        expect(reduced.slice(0, reduced.indexOf('animation: none;'))).toContain('.fi-goal .goal-ball')
        expect(css).not.toMatch(/fi-goal-ball[^;]*infinite/) // once
        expect(readFileSync('src/components/notifications/goal-card.svg', 'utf8')).toContain('<g transform="translate(742 206)"><g class="goal-ball">') // its place without the animation
    })
})

describe('one goal, one card', () => {
    it('the live scores in the browser and the row from the server are one event', async () => {
        const poll = await start(live(0, 0))
        await poll(live(1, 0)) // the page sees it first
        expect(document.querySelectorAll('[data-toast]')).toHaveLength(0)
        send(goal(5, 1, 0))
        send(goal(5, 1, 0)) // Realtime twice
        fetchNotifications.mockResolvedValue({ notifications: [goal(5, 1, 0)], unread: 1 })
        await act(async () => document.dispatchEvent(new Event('visibilitychange'))) // and the bell's own check
        await poll(live(1, 0))
        expect(document.querySelectorAll('[data-toast]')).toHaveLength(1)
        expect(cards()).toHaveLength(1)
    })

    it('a goal that is taken back and the same score again are two: each is shown once', async () => {
        const poll = await start(live(0, 0))
        await poll(live(1, 0))
        send(goal(5, 1, 0))
        await poll(live(0, 0))
        await userEvent.click(within(cards()[0]).getByRole('button', { name: 'Dismiss notification' }))
        await poll(live(1, 0))
        expect(cards()).toHaveLength(0) // not before the server says so
        send(goal(6, 1, 0)) // its own row: the server's key has the number of goals taken back
        fetchNotifications.mockResolvedValue({ notifications: [goal(6, 1, 0), goal(5, 1, 0)], unread: 2 })
        await act(async () => document.dispatchEvent(new Event('visibilitychange')))
        expect(document.querySelectorAll('[data-toast]')).toHaveLength(1)
        expect(said()).toEqual(['Goal. Barça 1, Real Madrid 0. Barça scored.'])
    })
})

describe('a countdown from the server', () => {
    it('says the kick-off in this person’s own time', async () => {
        await start()
        const kickoff = '2026-12-28T20:00:00Z'
        send({ ...goal(5, 0, 0), kind: 'countdown', title: '15 minutes to kick-off: Barça vs Real Madrid', body: 'La Liga', data: { kickoff } })
        const time = new Date(kickoff).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        const text = screen.getByText(/La Liga · kick-off/).textContent
        expect(text.replace(/^.*kick-off 0?/, '')).toBe(time.replace(/^0/, ''))
        expect(plain()).toEqual(['15 minutes to kick-off: Barça vs Real Madrid'])
    })
})
