// @vitest-environment jsdom
import React, { StrictMode } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../ToastContext'
import { AuthContextObject } from '../../context/useAuth'
import { NotificationsProvider } from '../../context/NotificationsContext'
import { fetchNotifications } from '../../services/notificationsApi'
import { resetToastKeys } from '../../utils/toastKeys'
import NotificationBell from './NotificationBell'

vi.mock('../../services/notificationsApi', () => ({
    fetchNotifications: vi.fn(),
    markNotificationsRead: vi.fn(),
    deleteNotification: vi.fn(),
    fetchNotificationPrefs: vi.fn(async () => ({ prefs: {} })),
}))

const row = (id, extra = {}) => ({
    id,
    user_id: 'u1',
    kind: 'standings',
    title: `Barça up to ${id}st`,
    body: 'La Liga table',
    link: '/league',
    image: null,
    data: {},
    dedupe_key: `standings:${id}`,
    created_at: new Date().toISOString(),
    read_at: null,
    ...extra,
})

// A fake Supabase Realtime client: records channels, lets a test push rows and statuses.
const fakeSupabase = () => {
    const channels = []
    return {
        channels,
        active: () => channels.filter((c) => !c.removed),
        channel: vi.fn((topic) => {
            const ch = {
                topic,
                removed: false,
                on: vi.fn((type, filter, cb) => {
                    Object.assign(ch, { type, filter, cb })
                    return ch
                }),
                subscribe: vi.fn((cb) => {
                    ch.status = cb
                    return ch
                }),
            }
            channels.push(ch)
            return ch
        }),
        removeChannel: vi.fn(async (ch) => {
            ch.removed = true
        }),
    }
}

const memoryStorage = () => {
    const data = new Map()
    return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) }
}

const tree = (supabase, user = { id: 'u1' }) => (
    <MemoryRouter>
        <ToastProvider>
            <AuthContextObject.Provider value={{ supabase, user }}>
                <NotificationsProvider>
                    <NotificationBell />
                </NotificationsProvider>
            </AuthContextObject.Provider>
        </ToastProvider>
    </MemoryRouter>
)

const toastTitles = () => [...document.querySelectorAll('[aria-live="polite"] .font-bold')].map((el) => el.textContent)
const poll = () => act(async () => document.dispatchEvent(new Event('visibilitychange')))

let shown
beforeEach(() => {
    vi.clearAllMocks()
    resetToastKeys()
    Object.defineProperty(window, 'localStorage', { value: memoryStorage(), configurable: true })
    fetchNotifications.mockResolvedValue({ notifications: [row(1)], unread: 1 })
    // Browser pop-ups on and allowed: an in-app toast must replace them while the tab is visible.
    shown = []
    window.Notification = vi.fn(function Notification(title) {
        shown.push(title)
    })
    window.Notification.permission = 'granted'
    window.localStorage.setItem('fi-browser-notifications', 'on')
})

afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    delete window.Notification
})

describe('Realtime notifications', () => {
    it('subscribes to the user’s own new rows and shows each once, in the bell and as a toast', async () => {
        const supabase = fakeSupabase()
        render(tree(supabase))
        await screen.findByRole('button', { name: 'Notifications, 1 unread' })
        const [channel] = supabase.active()
        expect(channel.type).toBe('postgres_changes')
        expect(channel.filter).toEqual({ event: 'INSERT', schema: 'public', table: 'notifications', filter: 'user_id=eq.u1' })

        act(() => channel.cb({ new: row(2) }))
        expect(toastTitles()).toEqual(['Barça up to 2st'])
        expect(screen.getByRole('button', { name: 'Notifications, 2 unread' })).toBeTruthy()
        expect(shown).toEqual([]) // the toast replaces the browser pop-up

        act(() => channel.cb({ new: row(2) })) // delivered twice
        fetchNotifications.mockResolvedValue({ notifications: [row(2), row(1)], unread: 2 })
        await poll() // and again by polling
        expect(toastTitles()).toEqual(['Barça up to 2st'])
        expect(shown).toEqual([])
    })

    it('falls back to polling when Realtime fails', async () => {
        const supabase = fakeSupabase()
        render(tree(supabase))
        await screen.findByRole('button', { name: 'Notifications, 1 unread' })
        const [channel] = supabase.channels
        act(() => channel.status('CHANNEL_ERROR')) // e.g. the table isn't in the realtime publication
        expect(supabase.removeChannel).toHaveBeenCalledWith(channel)

        fetchNotifications.mockResolvedValue({ notifications: [row(3), row(1)], unread: 2 })
        await poll()
        await waitFor(() => expect(toastTitles()).toEqual(['Barça up to 3st']))
    })

    it('uses browser pop-ups, not toasts, with the Pop-up switch off', async () => {
        window.localStorage.setItem('fi-toast-notifications', 'off')
        const supabase = fakeSupabase()
        render(tree(supabase))
        await screen.findByRole('button', { name: 'Notifications, 1 unread' })
        act(() => supabase.active()[0].cb({ new: row(4) }))
        expect(toastTitles()).toEqual([])
        expect(shown).toEqual(['Barça up to 4st'])
    })

    it('keeps one channel per tab: removed on sign-out, replaced for another user, safe under StrictMode', async () => {
        const supabase = fakeSupabase()
        const view = render(<StrictMode>{tree(supabase)}</StrictMode>)
        await screen.findByRole('button', { name: 'Notifications, 1 unread' })
        expect(supabase.active()).toHaveLength(1)
        expect(new Set(supabase.channels.map((c) => c.topic)).size).toBe(supabase.channels.length) // never a reused topic

        view.rerender(<StrictMode>{tree(supabase, { id: 'u2' })}</StrictMode>)
        expect(supabase.active().map((c) => c.filter.filter)).toEqual(['user_id=eq.u2'])

        view.rerender(<StrictMode>{tree(supabase, null)}</StrictMode>) // signed out
        expect(supabase.active()).toEqual([])

        view.rerender(<StrictMode>{tree(supabase)}</StrictMode>)
        view.unmount()
        expect(supabase.active()).toEqual([])
    })

    describe('joining again after a failure', () => {
        const tab = (visibility, online = true) => {
            vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibility)
            vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
        }
        const visible = () => act(async () => document.dispatchEvent(new Event('visibilitychange')))
        const online = () => act(async () => window.dispatchEvent(new Event('online')))
        const pass = (ms) => act(async () => vi.advanceTimersByTime(ms))
        const last = (supabase) => supabase.channels.at(-1)
        const start = async () => {
            vi.useFakeTimers()
            const supabase = fakeSupabase()
            const view = render(tree(supabase))
            await pass(0)
            act(() => last(supabase).status('SUBSCRIBED'))
            return { supabase, view }
        }

        it.each(['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'])('after %s in a hidden tab: when it is visible again, and new rows arrive', async (state) => {
            const { supabase } = await start()
            tab('hidden')
            act(() => last(supabase).status(state))
            expect(supabase.active()).toEqual([])
            await pass(10 * 60_000)
            expect(supabase.channels).toHaveLength(1) // not while hidden

            tab('visible')
            await visible()
            await pass(0)
            expect(supabase.active()).toHaveLength(1)
            expect(supabase.channels).toHaveLength(2)
            act(() => last(supabase).cb({ new: row(2) }))
            expect(toastTitles()).toEqual(['Barça up to 2st'])
        })

        it('when the browser is back online, one channel only, however many events arrive', async () => {
            const { supabase } = await start()
            tab('visible', false)
            act(() => last(supabase).status('CHANNEL_ERROR'))
            await pass(60_000)
            expect(supabase.channels).toHaveLength(1)

            tab('visible')
            await online()
            await visible()
            await online()
            await pass(60_000)
            await online() // already joined
            await pass(60_000)
            expect(supabase.channels).toHaveLength(2)
            expect(supabase.active()).toHaveLength(1)
        })

        it('waits longer after each failure in a row, up to 5 minutes, and starts over once joined', async () => {
            const { supabase } = await start()
            const failThenJoinAfter = async (ms) => {
                const count = supabase.channels.length
                act(() => last(supabase).status('CHANNEL_ERROR'))
                await visible() // events don't shorten the wait
                await pass(ms - 1)
                expect(supabase.channels).toHaveLength(count)
                await pass(1)
                expect(supabase.channels).toHaveLength(count + 1)
            }
            for (const ms of [2000, 4000, 8000, 16_000, 32_000, 64_000, 128_000, 256_000, 300_000, 300_000]) await failThenJoinAfter(ms)
            act(() => last(supabase).status('SUBSCRIBED'))
            await failThenJoinAfter(2000)
        })

        it('ignores a removed channel’s late callbacks, and stops on unmount', async () => {
            const { supabase, view } = await start()
            const [first] = supabase.channels
            act(() => first.status('CHANNEL_ERROR'))
            act(() => first.status('CLOSED')) // from removing it
            await pass(2000)
            expect(supabase.channels).toHaveLength(2)
            act(() => first.status('CHANNEL_ERROR'))
            expect(supabase.active()).toHaveLength(1)

            act(() => last(supabase).status('CHANNEL_ERROR'))
            view.unmount()
            await pass(10 * 60_000)
            window.dispatchEvent(new Event('online'))
            await pass(60_000)
            expect(supabase.channels).toHaveLength(2)
            expect(supabase.active()).toEqual([])
        })

        it('keeps polling every minute meanwhile', async () => {
            const { supabase } = await start()
            tab('visible', false)
            act(() => last(supabase).status('CHANNEL_ERROR'))
            const before = fetchNotifications.mock.calls.length
            await pass(3 * 60_000)
            expect(fetchNotifications).toHaveBeenCalledTimes(before + 3)
        })
    })
})
