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
vi.mock('./WeeklyEmailSettings', () => ({ default: () => null })) // needs a signed-in user; tested on its own
vi.mock('../../hooks/useRole', () => ({ useRole: () => ({ data: null }) })) // the test buttons: PushDevice.test.jsx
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
/** That many matches of Barça are on. */
const playing = (count) => ({
    ok: true,
    matches: Array.from({ length: count }, (_, i) => ({
        id: i + 1,
        status: 'live',
        is_international: false,
        competition: { name: 'Primera Division' },
        home_team: { id: 81, short_name: 'Barça' },
        away_team: { id: 201 + i, short_name: `Team ${i + 1}` },
        score: { home: 0, away: 0 },
    })),
})
const kickOff = (n) => `Kick-off: Barça vs Team ${n}`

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
    const view = render(tree(playing(0), settings))
    await act(async () => {})
    return (count) => act(async () => view.rerender(tree(playing(count), settings)))
}
const reminders = () => screen.findByRole('switch', { name: 'Match reminders' })

beforeEach(() => {
    vi.clearAllMocks()
    resetToastKeys()
    Object.defineProperty(window, 'localStorage', { value: { getItem: () => null, setItem() {} }, configurable: true })
    fetchNotificationPrefs.mockResolvedValue({ prefs: ALL_ON })
})

describe('notification types and live toasts', () => {
    it('apply at once when saved, off and on again, with no reload', async () => {
        updateNotificationPrefs.mockImplementation(async (change) => ({ prefs: { ...ALL_ON, ...change } }))
        const start = await setup()
        await start(1)
        expect(titles()).toEqual([kickOff(1)])

        await userEvent.click(await reminders())
        await start(2)
        expect(titles()).toEqual([kickOff(1)])

        await userEvent.click(await reminders())
        await start(3)
        expect(titles()).toEqual([kickOff(1), kickOff(3)])
    })

    it('stay as they were when saving fails', async () => {
        updateNotificationPrefs.mockRejectedValue(new Error('down'))
        const start = await setup()
        await userEvent.click(await reminders())
        await start(1)
        expect(titles()).toEqual([kickOff(1)])
    })

    it('are loaded without opening the settings', async () => {
        fetchNotificationPrefs.mockResolvedValue({ prefs: { ...ALL_ON, match_reminder: false } })
        const start = await setup(false)
        await start(1)
        expect(fetchNotificationPrefs).toHaveBeenCalledOnce()
        expect(titles()).toEqual([])
    })

    it('are all on when they can’t be loaded', async () => {
        fetchNotificationPrefs.mockRejectedValue(new Error('down'))
        const start = await setup(false)
        await start(1)
        expect(titles()).toEqual([kickOff(1)])
    })
})

describe.each([['community_hello', 'Say hello in Community'], ['community_talking', 'People are talking in Community'], ['community_mention', 'Mentions in Community']])('the switch for %s', (kind, name) => {
    const hello = () => screen.queryByRole('switch', { name })

    it('is only there for people who can see Community', async () => {
        const view = render(tree(playing(0)))
        await reminders()
        expect(hello()).toBeNull()
        view.rerender(tree(playing(0), true, true))
        expect(hello()).toBeTruthy()
    })

    it('saves', async () => {
        fetchNotificationPrefs.mockResolvedValue({ prefs: { ...ALL_ON, [kind]: true } })
        updateNotificationPrefs.mockImplementation(async (change) => ({ prefs: { ...ALL_ON, ...change } }))
        render(tree(playing(0), true, true))
        await reminders()
        await userEvent.click(hello())
        expect(updateNotificationPrefs).toHaveBeenCalledWith({ [kind]: false })
        expect(hello().getAttribute('aria-checked')).toBe('false')
    })
})
