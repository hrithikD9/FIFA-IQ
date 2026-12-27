// @vitest-environment jsdom
import React from 'react'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../ToastContext'
import { FollowsContextObject } from '../../context/useFollows'
import { NotificationsProvider } from '../../context/NotificationsContext'
import { fetchNotificationPrefs, updateNotificationPrefs } from '../../services/notificationsApi'
import { resetToastKeys } from '../../utils/toastKeys'
import LiveToasts from './LiveToasts'
import NotificationSettings from './NotificationSettings'

// The real provider, settings card and live toasts together.
vi.mock('../../services/footballApi', () => ({ fetchMatch: vi.fn() }))
vi.mock('../../services/notificationsApi', () => ({
    fetchNotifications: vi.fn(async () => ({ notifications: [], unread: 0 })),
    markNotificationsRead: vi.fn(),
    deleteNotification: vi.fn(),
    fetchNotificationPrefs: vi.fn(),
    updateNotificationPrefs: vi.fn(),
    sendTestNotification: vi.fn(),
}))

const ALL_ON = { match_reminder: true, result: true, schedule_change: true, standings: true, player: true, prediction: true }
const score = (home) => ({
    ok: true,
    matches: [
        {
            id: 1,
            status: 'live',
            is_international: false,
            competition: { name: 'Primera Division' },
            home_team: { id: 81, short_name: 'Barça' },
            away_team: { id: 86, short_name: 'Real Madrid' },
            score: { home, away: 0 },
        },
    ],
})

const tree = (poll, settings = true, community = false) => (
    <MemoryRouter>
        <ToastProvider>
            <FollowsContextObject.Provider value={{ follows: [{ entity_type: 'club', entity_id: 81 }] }}>
                <NotificationsProvider community={community}>
                    <LiveToasts poll={poll} />
                    {settings && <NotificationSettings />}
                </NotificationsProvider>
            </FollowsContextObject.Provider>
        </ToastProvider>
    </MemoryRouter>
)
const titles = () => [...document.querySelectorAll('[data-toast] .font-bold')].map((el) => el.textContent)
const setup = async (settings) => {
    const view = render(tree(score(0), settings))
    await act(async () => {})
    return (home) => act(async () => view.rerender(tree(score(home), settings)))
}
const results = () => screen.findByRole('switch', { name: 'Results' })

beforeEach(() => {
    vi.clearAllMocks()
    resetToastKeys()
    Object.defineProperty(window, 'localStorage', { value: { getItem: () => null, setItem() {} }, configurable: true })
    fetchNotificationPrefs.mockResolvedValue({ prefs: ALL_ON })
})

describe('notification types and live toasts', () => {
    it('apply at once when saved, off and on again, with no reload', async () => {
        updateNotificationPrefs.mockImplementation(async (change) => ({ prefs: { ...ALL_ON, ...change } }))
        const goal = await setup()
        await goal(1)
        expect(titles()).toEqual(['Goal: Barça 1–0 Real Madrid'])

        await userEvent.click(await results())
        await goal(2)
        expect(titles()).toEqual(['Goal: Barça 1–0 Real Madrid'])

        await userEvent.click(await results())
        await goal(3)
        expect(titles()).toEqual(['Goal: Barça 1–0 Real Madrid', 'Goal: Barça 3–0 Real Madrid'])
    })

    it('stay as they were when saving fails', async () => {
        updateNotificationPrefs.mockRejectedValue(new Error('down'))
        const goal = await setup()
        await userEvent.click(await results())
        await goal(1)
        expect(titles()).toEqual(['Goal: Barça 1–0 Real Madrid'])
    })

    it('are loaded without opening the settings', async () => {
        fetchNotificationPrefs.mockResolvedValue({ prefs: { ...ALL_ON, result: false } })
        const goal = await setup(false)
        await goal(1)
        expect(fetchNotificationPrefs).toHaveBeenCalledOnce()
        expect(titles()).toEqual([])
    })

    it('are all on when they can’t be loaded', async () => {
        fetchNotificationPrefs.mockRejectedValue(new Error('down'))
        const goal = await setup(false)
        await goal(1)
        expect(titles()).toEqual(['Goal: Barça 1–0 Real Madrid'])
    })
})

describe.each([['community_hello', 'Say hello in Community'], ['community_talking', 'People are talking in Community'], ['community_mention', 'Mentions in Community']])('the switch for %s', (kind, name) => {
    const hello = () => screen.queryByRole('switch', { name })

    it('is only there for people who can see Community', async () => {
        const view = render(tree(score(0)))
        await results()
        expect(hello()).toBeNull()
        view.rerender(tree(score(0), true, true))
        expect(hello()).toBeTruthy()
    })

    it('saves', async () => {
        fetchNotificationPrefs.mockResolvedValue({ prefs: { ...ALL_ON, [kind]: true } })
        updateNotificationPrefs.mockImplementation(async (change) => ({ prefs: { ...ALL_ON, ...change } }))
        render(tree(score(0), true, true))
        await results()
        await userEvent.click(hello())
        expect(updateNotificationPrefs).toHaveBeenCalledWith({ [kind]: false })
        expect(hello().getAttribute('aria-checked')).toBe('false')
    })
})
