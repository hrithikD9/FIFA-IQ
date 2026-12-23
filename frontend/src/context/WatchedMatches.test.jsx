// @vitest-environment jsdom
import React from 'react'
import { act, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/ToastContext'
import WatchToggle from '../components/football/WatchToggle'
import { NotificationsProvider } from './NotificationsContext'
import { NotificationsContextObject, useNotifications } from './useNotifications'
import { WatchedMatchesProvider } from './WatchedMatchesContext'
import { useWatchedMatches } from './useWatchedMatches'
import { fetchNotifications } from '../services/notificationsApi'
import { claimToast, resetToastKeys } from '../utils/toastKeys'

vi.mock('../services/notificationsApi', () => ({ fetchNotifications: vi.fn(), markNotificationsRead: vi.fn(), deleteNotification: vi.fn(), fetchNotificationPrefs: vi.fn(async () => ({ prefs: {} })) }))

const MIN = 60_000
const KICKOFF = Date.parse('2026-12-20T20:00:00Z')
const match = (id, extra = {}) => ({
    id,
    status: 'scheduled',
    utc_date: new Date(KICKOFF).toISOString(),
    competition: { name: 'Primera Division' },
    home_team: { id: 81, short_name: 'Barça' },
    away_team: { id: 86, short_name: 'Real Madrid' },
    ...extra,
})
const memory = () => {
    const data = {}
    return { getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = String(v)), removeItem: (k) => delete data[k] }
}
const tick = (ms) => act(async () => vi.advanceTimersByTime(ms))

// Scheduling, with the alert function replaced by a spy.
const renderWithSpy = (ui, alert = vi.fn()) => {
    render(
        <ToastProvider>
            <NotificationsContextObject.Provider value={{ alert }}>
                <WatchedMatchesProvider userId="u1">{ui}</WatchedMatchesProvider>
            </NotificationsContextObject.Provider>
        </ToastProvider>,
    )
    return alert
}
const toggle = () => screen.getByRole('button', { name: 'Notify me about this match' })

beforeEach(() => {
    vi.useFakeTimers()
    Object.defineProperty(window, 'localStorage', { value: memory(), configurable: true })
    resetToastKeys()
})

afterEach(() => {
    vi.useRealTimers()
})

describe('Notify me', () => {
    it('is a toggle button that saves the match for this user', async () => {
        vi.setSystemTime(KICKOFF - 3 * 60 * MIN)
        renderWithSpy(<WatchToggle match={match(1)} />)
        expect(toggle().getAttribute('aria-pressed')).toBe('false')
        await act(async () => toggle().click())
        expect(toggle().getAttribute('aria-pressed')).toBe('true')
        expect(JSON.parse(window.localStorage.getItem('fi-watched:u1')).map((e) => e.id)).toEqual([1])
        await act(async () => toggle().click())
        expect(toggle().getAttribute('aria-pressed')).toBe('false')
    })

    it('is not offered for finished matches, and a finished one leaves the list', async () => {
        vi.setSystemTime(KICKOFF - 3 * 60 * MIN)
        window.localStorage.setItem('fi-watched:u1', JSON.stringify([{ id: 1, kickoff: match(1).utc_date, home: 'Barça', away: 'Real Madrid' }]))
        renderWithSpy(<WatchToggle match={match(1, { status: 'finished' })} />)
        await tick(0)
        expect(screen.queryByRole('button')).toBeNull()
        expect(JSON.parse(window.localStorage.getItem('fi-watched:u1'))).toEqual([])
    })

    it('alerts 1 hour and 15 minutes before kick-off', async () => {
        vi.setSystemTime(KICKOFF - 2 * 60 * MIN)
        const alert = renderWithSpy(<WatchToggle match={match(1)} />)
        await act(async () => toggle().click())
        await tick(59 * MIN)
        expect(alert).not.toHaveBeenCalled()
        await tick(MIN)
        expect(alert).toHaveBeenLastCalledWith(expect.objectContaining({ keys: ['soon60:1'], title: '1 hour to kick-off: Barça vs Real Madrid', link: '/results/1' }))
        await tick(45 * MIN)
        expect(alert).toHaveBeenLastCalledWith(expect.objectContaining({ keys: ['soon15:1'], title: '15 minutes to kick-off: Barça vs Real Madrid' }))
        expect(alert).toHaveBeenCalledTimes(2)
    })

    it('skips alerts already passed when turned on late (40 minutes before)', async () => {
        vi.setSystemTime(KICKOFF - 40 * MIN)
        const alert = renderWithSpy(<WatchToggle match={match(1)} />)
        await act(async () => toggle().click())
        await tick(60 * MIN)
        expect(alert.mock.calls.map(([a]) => a.keys[0])).toEqual(['soon15:1'])
    })

    it('moves the alerts when the kick-off time changes', async () => {
        vi.setSystemTime(KICKOFF - 2 * 60 * MIN)
        const alert = vi.fn()
        const Page = ({ m }) => <WatchToggle match={m} />
        const view = render(
            <ToastProvider>
                <NotificationsContextObject.Provider value={{ alert }}>
                    <WatchedMatchesProvider userId="u1">
                        <Page m={match(1)} />
                    </WatchedMatchesProvider>
                </NotificationsContextObject.Provider>
            </ToastProvider>,
        )
        await act(async () => toggle().click())
        // Rescheduled one hour later.
        view.rerender(
            <ToastProvider>
                <NotificationsContextObject.Provider value={{ alert }}>
                    <WatchedMatchesProvider userId="u1">
                        <Page m={match(1, { utc_date: new Date(KICKOFF + 60 * MIN).toISOString() })} />
                    </WatchedMatchesProvider>
                </NotificationsContextObject.Provider>
            </ToastProvider>,
        )
        await tick(60 * MIN) // the old 1-hour moment
        expect(alert).not.toHaveBeenCalled()
        await tick(60 * MIN)
        expect(alert).toHaveBeenCalledWith(expect.objectContaining({ keys: ['soon60:1'] }))
    })

    it(`refuses a 21st match with a message`, async () => {
        vi.setSystemTime(KICKOFF - 3 * 60 * MIN)
        const full = Array.from({ length: 20 }, (_, i) => ({ id: 100 + i, kickoff: match(1).utc_date, home: 'A', away: 'B' }))
        window.localStorage.setItem('fi-watched:u1', JSON.stringify(full))
        renderWithSpy(<WatchToggle match={match(1)} />)
        await act(async () => toggle().click())
        expect(toggle().getAttribute('aria-pressed')).toBe('false')
        expect(screen.getByText('You can get alerts for up to 20 matches')).toBeTruthy()
    })
})

describe('alert delivery', () => {
    let visibility
    let shown
    const Fire = () => {
        const { alert } = useNotifications()
        return <button onClick={() => alert({ keys: ['soon60:1'], title: '1 hour to kick-off: Barça vs Real Madrid', message: 'm', link: '/results/1' })}>fire</button>
    }
    const renderReal = () =>
        render(
            <MemoryRouter>
                <ToastProvider>
                    <NotificationsProvider>
                        <Fire />
                    </NotificationsProvider>
                </ToastProvider>
            </MemoryRouter>,
        )
    const toastTitles = () => [...document.querySelectorAll('[aria-live="polite"] .font-bold')].map((el) => el.textContent)

    beforeEach(() => {
        vi.useRealTimers()
        fetchNotifications.mockResolvedValue({ notifications: [], unread: 0 })
        visibility = 'visible'
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
        shown = []
        window.Notification = vi.fn(function Notification(title, options) {
            shown.push({ title, tag: options.tag })
        })
        window.Notification.permission = 'granted'
    })
    afterEach(() => {
        delete window.Notification
        delete document.visibilityState
    })

    it('is an in-app toast in a visible tab, once', async () => {
        renderReal()
        await act(async () => screen.getByText('fire').click())
        await act(async () => screen.getByText('fire').click())
        expect(toastTitles()).toEqual(['1 hour to kick-off: Barça vs Real Madrid'])
        expect(shown).toEqual([])
    })

    it('is a browser pop-up in a hidden tab only when those are on', async () => {
        visibility = 'hidden'
        renderReal()
        await act(async () => screen.getByText('fire').click())
        expect(shown).toEqual([]) // browser pop-ups off
        resetToastKeys()
        window.localStorage.setItem('fi-browser-notifications', 'on')
        renderReal()
        await act(async () => screen.getAllByText('fire')[1].click())
        expect(shown).toEqual([{ title: '1 hour to kick-off: Barça vs Real Madrid', tag: 'fifa-iq-soon60:1' }])
    })

    it('shows nothing in a visible tab with the Pop-up switch off', async () => {
        window.localStorage.setItem('fi-toast-notifications', 'off')
        window.localStorage.setItem('fi-browser-notifications', 'on')
        renderReal()
        await act(async () => screen.getByText('fire').click())
        expect(toastTitles()).toEqual([])
        expect(shown).toEqual([])
    })

    it('does not repeat an event another source already showed', async () => {
        claimToast(['soon60:1'])
        renderReal()
        await act(async () => screen.getByText('fire').click())
        expect(toastTitles()).toEqual([])
    })
})

// Used so the hook is exercised outside the toggle too.
it('is unavailable outside the app shell', () => {
    const Probe = () => <p>{String(useWatchedMatches().available)}</p>
    render(<Probe />)
    expect(screen.getByText('false')).toBeTruthy()
})
