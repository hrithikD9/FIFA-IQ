// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { cwd } from 'node:process'
import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NotificationsProvider } from '../../context/NotificationsContext'
import NotificationsPage from '../../pages/Notifications'
import { fetchNotificationPrefs, fetchNotifications, markNotificationsRead } from '../../services/notificationsApi'
import { PREF_KINDS, brief } from '../../utils/notifications'
import { resetToastKeys } from '../../utils/toastKeys'
import { localDateTime } from '../../utils/time'
import { tourBlocker } from '../../utils/tour'
import { ToastProvider } from '../ToastContext'
import NotificationBell from './NotificationBell'

vi.mock('./WeeklyEmailSettings', () => ({ default: () => null })) // needs a signed-in user; tested on its own
vi.mock('../tour/PageTour', () => ({ default: () => null })) // needs a signed-in user; tested on its own
vi.mock('../../hooks/useRole', () => ({ useRole: () => ({ data: null }) })) // the test buttons: PushDevice.test.jsx
vi.mock('../../services/notificationsApi', () => ({
    fetchNotifications: vi.fn(),
    markNotificationsRead: vi.fn(),
    deleteNotification: vi.fn(),
    fetchNotificationPrefs: vi.fn(),
    updateNotificationPrefs: vi.fn(),
    sendTestNotification: vi.fn(),
}))

const LONG = `Maintenance tonight.\n${'The app will be slow for a while. '.repeat(12)}Thank you.`
const announcement = {
    id: 5,
    kind: 'announcement',
    title: 'Planned maintenance',
    body: LONG,
    link: null,
    image: null,
    data: {},
    created_at: '2026-12-25T09:30:00Z',
    read_at: null,
}
const account = { ...announcement, id: 6, kind: 'account', title: 'You can comment again', body: 'A moderator ended your pause.' }

const renderApp = (path = '/dashboard') =>
    render(
        <MemoryRouter initialEntries={[path]}>
            <ToastProvider>
                <NotificationsProvider>
                    <NotificationBell />
                    <Routes>
                        <Route path="/dashboard" element={<p>dashboard</p>} />
                        <Route path="/notifications" element={<NotificationsPage />} />
                    </Routes>
                </NotificationsProvider>
            </ToastProvider>
        </MemoryRouter>,
    )

const serve = (...notifications) => fetchNotifications.mockResolvedValue({ notifications, unread: notifications.filter((n) => !n.read_at).length })
const box = (name) => screen.getByRole('dialog', { name })
const bell = () => screen.getByRole('button', { name: /^Notifications/ })
const arrive = async (n) => {
    renderApp()
    await waitFor(() => expect(fetchNotifications).toHaveBeenCalled())
    await act(async () => {})
    serve(n)
    await act(async () => document.dispatchEvent(new Event('visibilitychange')))
}
const storage = new Map()
const toast = () => document.querySelector('[data-toast]')

beforeEach(() => {
    vi.clearAllMocks()
    resetToastKeys()
    storage.clear()
    const localStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)) }
    Object.defineProperty(window, 'localStorage', { value: localStorage, configurable: true })
    // jsdom has no showModal(); the browser's part (focus kept inside, Escape) was checked in Chromium.
    window.HTMLDialogElement.prototype.showModal = vi.fn(function showModal() {
        this.open = true
    })
    window.HTMLDialogElement.prototype.close = vi.fn(function close() {
        this.open = false
        this.dispatchEvent(new Event('close'))
    })
    serve()
    markNotificationsRead.mockResolvedValue({ unread: 0 })
    fetchNotificationPrefs.mockResolvedValue({ prefs: {} })
})

afterEach(() => {
    delete window.HTMLDialogElement.prototype.showModal
    delete window.HTMLDialogElement.prototype.close
    vi.restoreAllMocks()
    delete window.Notification
})

describe('NoticeBox', () => {
    it('links to the new room if a request for one was approved, and closes', async () => {
        const n = { ...account, title: 'Your Community room is open', body: 'The room “Dhaka XI” is open now.', data: { room_id: 12 } }
        serve(n)
        renderApp()
        await userEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }))
        await userEvent.click(within(box('Notifications')).getByText(n.title))
        const link = within(box(n.title)).getByRole('link', { name: 'Go to the room →' })
        expect(link.getAttribute('href')).toBe('/community/12')
        expect(document.activeElement.textContent).toBe('Got it')
        await userEvent.click(link)
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(screen.queryByText('dashboard')).toBeNull()
    })

    it.each([
        ['Announcement', announcement],
        ['Your account', account],
    ])('opens from the bell: %s', async (label, n) => {
        serve(n)
        renderApp()
        await userEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }))
        await userEvent.click(within(box('Notifications')).getByText(n.title))

        const dialog = box(n.title)
        expect(dialog.showModal).toHaveBeenCalledTimes(1)
        expect(within(dialog).getByText(label)).toBeTruthy()
        const text = document.getElementById(dialog.getAttribute('aria-describedby'))
        expect(text.querySelector('p').textContent).toBe(n.body) // all of it
        expect(text.textContent).not.toContain('Paused until')
        expect(within(dialog).queryByRole('link')).toBeNull()
        expect(text.querySelector('time').textContent).toBe(localDateTime(n.created_at))
        expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Got it' }))
        expect(document.body.style.overflow).toBe('hidden')
        expect(screen.queryByRole('dialog', { name: 'Notifications' })).toBeNull() // the dropdown closed
        expect(markNotificationsRead).toHaveBeenCalledWith([n.id])
        expect(screen.getByText('dashboard')).toBeTruthy() // didn't leave the page

        await userEvent.click(within(dialog).getByRole('button', { name: 'Got it' }))
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(document.activeElement).toBe(bell())
        expect(document.body.style.overflow).toBe('')
    })

    it('says until when a pause lasts, in the reader’s own time', async () => {
        serve({ ...account, data: { muted_until: '2026-12-26T18:30:00+00:00' } })
        renderApp('/notifications')
        await userEvent.click(await screen.findByRole('button', { name: /^You can comment again/ }))
        const until = within(box(account.title)).getByText(/^Paused until/)
        expect(until.textContent).toBe(`Paused until ${localDateTime('2026-12-26T18:30:00Z')}`)
        expect(document.getElementById(box(account.title).getAttribute('aria-describedby')).contains(until)).toBe(true)
    })

    it('opens from the notifications page, also when already read, and leaves the focus where the browser put it', async () => {
        serve({ ...account, read_at: '2026-12-25T10:00:00Z' })
        renderApp('/notifications')
        const row = await screen.findByRole('button', { name: /^You can comment again/ })
        await userEvent.click(row)
        const dialog = box(account.title)
        expect(markNotificationsRead).not.toHaveBeenCalled()
        row.focus() // as a real dialog does when it closes
        act(() => dialog.close())
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(document.activeElement).toBe(row)
    })

    it('comes as a toast in its own colour with the start of the message, which opens the whole of it', async () => {
        await arrive(announcement)
        expect(toast().querySelector('.bg-amber-500')).toBeTruthy()
        expect(toast().textContent).toContain(brief(LONG))
        expect(toast().textContent).not.toContain('Thank you.')

        await userEvent.click(within(toast()).getByRole('button', { name: /Planned maintenance/ }))
        expect(toast()).toBeNull()
        expect(box(announcement.title).textContent).toContain('Thank you.')
        expect(markNotificationsRead).toHaveBeenCalledWith([5])
        await userEvent.click(screen.getByRole('button', { name: 'Got it' }))
        expect(document.activeElement).toBe(bell())
    })

    it('leaves the usual colour to account notices', async () => {
        await arrive(account)
        expect(toast().textContent).toContain(account.body)
        expect(toast().querySelector('.bg-amber-500')).toBeNull()
    })

    it('opens from a browser pop-up', async () => {
        const shown = []
        window.Notification = vi.fn(function Notification() {
            this.close = vi.fn()
            shown.push(this)
        })
        window.Notification.permission = 'granted'
        vi.spyOn(window, 'focus').mockImplementation(() => {})
        storage.set('fi-browser-notifications', 'on').set('fi-toast-notifications', 'off')
        await arrive(announcement)
        expect(shown).toHaveLength(1)
        act(() => shown[0].onclick())
        expect(box(announcement.title)).toBeTruthy()
        expect(markNotificationsRead).toHaveBeenCalledWith([5])
    })

    it('keeps Escape from also closing what is open behind it, and holds back a tour', async () => {
        await arrive(account)
        await userEvent.click(within(toast()).getByRole('button', { name: /You can comment again/ }))
        const behind = vi.fn()
        document.addEventListener('keydown', behind)
        const event = fireEvent.keyDown(screen.getByRole('button', { name: 'Got it' }), { key: 'Escape' })
        fireEvent.keyDown(screen.getByRole('button', { name: 'Got it' }), { key: 'Tab' })
        document.removeEventListener('keydown', behind)
        expect(event).toBe(true) // not cancelled, so the browser closes the dialog
        expect(behind.mock.calls.map(([e]) => e.key)).toEqual(['Tab'])
        expect(tourBlocker()).toBe(box(account.title))
    })
})

describe('notice kinds', () => {
    it('have no switch in the settings', async () => {
        renderApp('/notifications')
        await screen.findByRole('switch', { name: 'Results' })
        expect(PREF_KINDS).not.toContain('account')
        expect(PREF_KINDS).not.toContain('announcement')
        expect(screen.queryByRole('switch', { name: /account|announcement/i })).toBeNull()
    })

    it('shorten a long message without cutting an emoji in half', () => {
        expect(brief('short')).toBe('short')
        expect(brief('x'.repeat(120))).toBe('x'.repeat(120))
        expect(brief('⚽🏆'.repeat(80))).toBe(`${'⚽🏆'.repeat(60)}…`)
    })
})

it('the glow stands still for people who asked for less motion', () => {
    const css = readFileSync(`${cwd()}/src/components/notifications/NoticeBox.css`, 'utf8')
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.notice-box::before \{\s*animation: none;/)
})
