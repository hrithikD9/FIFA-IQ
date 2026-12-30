// @vitest-environment jsdom
import React from 'react'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NotificationsProvider } from '../../context/NotificationsContext'
import NotificationsPage from '../../pages/Notifications'
import {
    fetchNotificationPrefs,
    fetchNotifications,
    markNotificationsRead,
    sendTestNotification,
    updateNotificationPrefs,
} from '../../services/notificationsApi'
import NotificationBell from './NotificationBell'

vi.mock('./WeeklyEmailSettings', () => ({ default: () => null })) // needs a signed-in user; tested on its own
vi.mock('../tour/PageTour', () => ({ default: () => null })) // needs a signed-in user; tested on its own
vi.mock('../../hooks/useRole', () => ({ useRole: () => ({ data: { role: 'moderator', can_moderate: true } }) })) // everyone else: PushDevice.test.jsx
vi.mock('../../services/notificationsApi', () => ({
    fetchNotifications: vi.fn(),
    markNotificationsRead: vi.fn(),
    deleteNotification: vi.fn(),
    fetchNotificationPrefs: vi.fn(),
    updateNotificationPrefs: vi.fn(),
    sendTestNotification: vi.fn(),
}))

const note = (id, extra = {}) => ({
    id,
    kind: 'result',
    title: `FT: Barça ${id}–0 Real Madrid`,
    body: 'Primera Division · Barça win',
    link: `/results/${id}`,
    image: null,
    data: {},
    created_at: new Date().toISOString(),
    read_at: null,
    ...extra,
})

const renderApp = (ui, path = '/dashboard') =>
    render(
        <MemoryRouter initialEntries={[path]}>
            <NotificationsProvider>
                <Routes>
                    <Route path="/dashboard" element={ui} />
                    <Route path="/notifications" element={<NotificationsPage />} />
                    <Route path="/results/:id" element={<p>scorecard page</p>} />
                </Routes>
            </NotificationsProvider>
        </MemoryRouter>,
    )

const memoryStorage = () => {
    const data = new Map()
    return {
        getItem: (k) => (data.has(k) ? data.get(k) : null),
        setItem: (k, v) => data.set(k, String(v)),
        removeItem: (k) => data.delete(k),
        clear: () => data.clear(),
    }
}

beforeEach(() => {
    vi.clearAllMocks()
    Object.defineProperty(window, 'localStorage', { value: memoryStorage(), configurable: true })
    fetchNotifications.mockResolvedValue({ notifications: [note(2), note(1, { read_at: '2026-12-02T10:00:00Z' })], unread: 1 })
    markNotificationsRead.mockResolvedValue({ unread: 0 })
    fetchNotificationPrefs.mockResolvedValue({
        prefs: { match_reminder: true, result: true, schedule_change: true, standings: true, player: true, prediction: true },
    })
})

afterEach(() => {
    delete window.Notification
})

describe('NotificationBell', () => {
    it('shows the unread count and opens a notification', async () => {
        renderApp(<NotificationBell />)
        const bell = await screen.findByRole('button', { name: 'Notifications, 1 unread' })
        await userEvent.click(bell)
        const panel = screen.getByRole('dialog', { name: 'Notifications' })
        expect(within(panel).getAllByRole('listitem')).toHaveLength(2)

        await userEvent.click(within(panel).getByText('FT: Barça 2–0 Real Madrid'))
        expect(markNotificationsRead).toHaveBeenCalledWith([2])
        expect(screen.getByText('scorecard page')).toBeTruthy()
    })

    it('a red card doesn’t look like a goal', async () => {
        const goal = note(5, { kind: 'goal', title: 'GOAL! Barça 1–0 Real Madrid', image: 'https://crests/81.png' })
        const red = note(6, { kind: 'goal', title: 'Red card: Vini Jr. (Real Madrid)', image: 'https://crests/86.png', data: { card: 'red' } })
        fetchNotifications.mockResolvedValue({ notifications: [red, goal], unread: 2 })
        renderApp(<NotificationBell />)
        await userEvent.click(await screen.findByRole('button', { name: 'Notifications, 2 unread' }))
        const [first, second] = within(screen.getByRole('dialog', { name: 'Notifications' })).getAllByRole('listitem')
        expect(first.querySelector('.lucide-rectangle-vertical').parentElement.className).toContain('text-[#E02B33]')
        expect(second.querySelector('.lucide-goal').parentElement.className).toContain('text-fi-win')
    })

    it('marks everything read', async () => {
        renderApp(<NotificationBell />)
        await userEvent.click(await screen.findByRole('button', { name: /notifications, 1 unread/i }))
        await userEvent.click(screen.getByRole('button', { name: /mark all read/i }))
        expect(markNotificationsRead).toHaveBeenCalledWith(null)
        expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy()
    })

    it('pops up only notifications that arrive after the first load, when enabled', async () => {
        const shown = []
        window.Notification = vi.fn(function Notification(title, options) {
            shown.push({ title, ...options })
        })
        window.Notification.permission = 'granted'
        window.localStorage.setItem('fi-browser-notifications', 'on')

        renderApp(<NotificationBell />)
        await screen.findByRole('button', { name: 'Notifications, 1 unread' })
        expect(shown).toEqual([]) // existing notifications never pop up

        fetchNotifications.mockResolvedValue({ notifications: [note(3), note(2), note(1)], unread: 3 })
        await act(async () => document.dispatchEvent(new Event('visibilitychange')))
        await waitFor(() => expect(shown.map((s) => s.title)).toEqual(['FT: Barça 3–0 Real Madrid']))
        expect(shown[0].body).toBe('Primera Division · Barça win')
    })
})

describe('Notifications page', () => {
    it('filters unread and saves notification settings', async () => {
        updateNotificationPrefs.mockResolvedValue({
            prefs: { match_reminder: true, result: true, schedule_change: true, standings: true, player: false, prediction: true },
        })
        renderApp(null, '/notifications')
        expect(await screen.findByText('FT: Barça 1–0 Real Madrid')).toBeTruthy()

        await userEvent.click(screen.getByRole('radio', { name: 'Unread' }))
        expect(screen.queryByText('FT: Barça 1–0 Real Madrid')).toBeNull()

        const playerSwitch = await screen.findByRole('switch', { name: 'Player goals & assists' })
        expect(playerSwitch.getAttribute('aria-checked')).toBe('true')
        await userEvent.click(playerSwitch)
        expect(updateNotificationPrefs).toHaveBeenCalledWith({ player: false })
        expect(screen.getByRole('switch', { name: 'Player goals & assists' }).getAttribute('aria-checked')).toBe('false')
    })

    it.each([
        ['comment_like', 'Likes on my comments'],
        ['comment_reply', 'Replies to my comments'],
    ])('has a switch for %s', async (kind, name) => {
        const on = { result: true, comment_like: true, comment_reply: true }
        fetchNotificationPrefs.mockResolvedValue({ prefs: on })
        updateNotificationPrefs.mockResolvedValue({ prefs: { ...on, [kind]: false } })
        renderApp(null, '/notifications')
        const button = await screen.findByRole('switch', { name })
        expect(button.getAttribute('aria-checked')).toBe('true')
        await userEvent.click(button)
        expect(updateNotificationPrefs).toHaveBeenCalledWith({ [kind]: false })
        expect(button.getAttribute('aria-checked')).toBe('false')
        const names = screen.getAllByRole('switch').map((s) => s.getAttribute('aria-label'))
        expect(names.indexOf('Replies to my comments')).toBe(names.indexOf('Likes on my comments') + 1)
    })

    it('rolls a setting back when saving fails', async () => {
        updateNotificationPrefs.mockRejectedValue(new Error('Notifications aren’t available right now.'))
        renderApp(null, '/notifications')
        await userEvent.click(await screen.findByRole('switch', { name: 'Results' }))
        expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Notifications aren’t available right now.')
        expect(screen.getByRole('switch', { name: 'Results' }).getAttribute('aria-checked')).toBe('true')
    })

    it('sends a test notification and asks for pop-up permission', async () => {
        sendTestNotification.mockResolvedValue({ id: 9 })
        window.Notification = vi.fn()
        window.Notification.permission = 'default'
        window.Notification.requestPermission = vi.fn(async () => 'granted')
        renderApp(null, '/notifications')

        await userEvent.click(await screen.findByRole('button', { name: /send a test notification/i }))
        expect(await screen.findByText('Sent: check the bell.')).toBeTruthy()
        expect(fetchNotifications.mock.calls.length).toBeGreaterThan(1) // refreshed

        await userEvent.click(screen.getByRole('switch', { name: 'Browser pop-ups' }))
        expect(window.Notification.requestPermission).toHaveBeenCalled()
        expect(screen.getByRole('switch', { name: 'Browser pop-ups' }).getAttribute('aria-checked')).toBe('true')
        expect(window.localStorage.getItem('fi-browser-notifications')).toBe('on')
    })
})
