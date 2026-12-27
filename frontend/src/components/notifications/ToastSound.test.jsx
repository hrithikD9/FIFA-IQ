// @vitest-environment jsdom
import React, { useEffect } from 'react'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../ToastContext'
import { AuthContextObject } from '../../context/useAuth'
import { NotificationsProvider } from '../../context/NotificationsContext'
import { useNotifications } from '../../context/useNotifications'
import NotificationsPage from '../../pages/Notifications'
import { fetchNotificationPrefs, fetchNotifications } from '../../services/notificationsApi'
import { closeTour, openTour } from '../../utils/tourGate'
import { resetToastKeys } from '../../utils/toastKeys'
import { SOUND_THROTTLE_MS, playToastSound, resetToastSound } from '../../utils/toastSound'

vi.mock('../tour/PageTour', () => ({ default: () => null })) // tested on its own
vi.mock('../../services/notificationsApi', () => ({
    fetchNotifications: vi.fn(),
    markNotificationsRead: vi.fn(),
    deleteNotification: vi.fn(),
    fetchNotificationPrefs: vi.fn(),
    updateNotificationPrefs: vi.fn(),
    sendTestNotification: vi.fn(),
}))

// A fake Web Audio API: records each oscillator started (two per chime).
let contexts
let notes
let played // { freq, at, end } of each note
let outputs // what each note plays into
class FakeAudioContext {
    constructor() {
        this.state = 'suspended'
        this.currentTime = 0
        this.destination = {}
        contexts.push(this)
    }
    resume() {
        this.state = 'running'
        return Promise.resolve()
    }
    createOscillator() {
        const osc = {
            type: 'sine',
            frequency: { value: 0 },
            connect: (node) => node,
            start: (at) => {
                notes.push(osc.type)
                played.push({ freq: osc.frequency.value, at })
            },
            stop: (at) => (played.at(-1).end = at),
        }
        return osc
    }
    createGain() {
        return { gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} }, connect: (node) => (outputs.push(node), node) }
    }
    createDynamicsCompressor() {
        const param = () => ({ value: 0 })
        return { compressor: true, threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(), connect: (node) => node }
    }
}
// One entry per chime: 'soft' (sine) or 'bright' (triangle).
const chimes = () => notes.filter((_, i) => i % 2 === 0).map((type) => (type === 'triangle' ? 'bright' : 'soft'))

const row = (id) => ({
    id,
    user_id: 'u1',
    kind: 'standings',
    title: `Barça up to ${id}st`,
    body: 'La Liga table',
    link: '/league',
    image: null,
    data: {},
    created_at: new Date().toISOString(),
    read_at: null,
})

const fakeSupabase = () => {
    const channels = []
    return {
        channels,
        channel: vi.fn(() => {
            const ch = {
                on: (type, filter, cb) => Object.assign(ch, { cb }),
                subscribe: () => ch,
            }
            channels.push(ch)
            return ch
        }),
        removeChannel: vi.fn(),
    }
}

const memoryStorage = () => {
    const data = new Map()
    return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) }
}

let alertFn
const GrabAlert = () => {
    const { alert } = useNotifications()
    useEffect(() => {
        alertFn = alert
    })
    return null
}

const renderApp = (path = '/dashboard') => {
    const supabase = fakeSupabase()
    render(
        <MemoryRouter initialEntries={[path]}>
            <ToastProvider>
                <AuthContextObject.Provider value={{ supabase, user: { id: 'u1' } }}>
                    <NotificationsProvider>
                        <Routes>
                            <Route path="/dashboard" element={<GrabAlert />} />
                            <Route path="/notifications" element={<NotificationsPage />} />
                        </Routes>
                    </NotificationsProvider>
                </AuthContextObject.Provider>
            </ToastProvider>
        </MemoryRouter>,
    )
    return { push: (r) => act(() => supabase.channels.at(-1).cb({ new: r })) }
}

const toastTitles = () => [...document.querySelectorAll('[aria-live="polite"] .font-bold')].map((el) => el.textContent)
// The first load runs on a 0 ms timer: let it finish inside act.
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))
const firstClick = () => act(() => document.body.click())
const setVisibility = (state) => Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })

let shown
beforeEach(() => {
    vi.clearAllMocks()
    resetToastKeys()
    resetToastSound()
    contexts = []
    notes = []
    played = []
    outputs = []
    window.AudioContext = FakeAudioContext
    Object.defineProperty(window, 'localStorage', { value: memoryStorage(), configurable: true })
    fetchNotifications.mockResolvedValue({ notifications: [], unread: 0 })
    fetchNotificationPrefs.mockResolvedValue({ prefs: { match_reminder: true, result: true } })
    shown = []
    window.Notification = vi.fn(function Notification(title) {
        shown.push(title)
    })
    window.Notification.permission = 'granted'
})

afterEach(() => {
    delete window.AudioContext
    delete window.Notification
    delete document.visibilityState // back to jsdom's own 'visible'
    vi.restoreAllMocks()
})

describe('toast sound', () => {
    it('plays a soft chime when a notification toast is shown', async () => {
        const { push } = renderApp()
        await settle()
        await firstClick()
        push(row(1))
        expect(toastTitles()).toEqual(['Barça up to 1st'])
        expect(chimes()).toEqual(['soft'])
    })

    it('a mention in Community has the sound of messages', async () => {
        const { push } = renderApp()
        await settle()
        await firstClick()
        push({ ...row(1), kind: 'community_mention', title: 'Ana mentioned you in General' })
        expect(toastTitles()).toEqual(['Ana mentioned you in General'])
        expect(played).toHaveLength(3)
    })

    it.each(['soft', 'bright'])('the %s chime is 0.5-0.7 s of 800-2000 Hz notes through a compressor', async (kind) => {
        renderApp()
        await settle()
        await firstClick()
        expect(playToastSound(kind)).toBe(true)
        expect(chimes()).toEqual([kind])
        played.forEach(({ freq }) => {
            expect(freq).toBeGreaterThanOrEqual(800)
            expect(freq).toBeLessThanOrEqual(2000)
        })
        const length = Math.max(...played.map((n) => n.end)) - played[0].at
        expect(length).toBeGreaterThanOrEqual(0.5)
        expect(length).toBeLessThanOrEqual(0.7)
        expect(outputs).toHaveLength(2)
        expect(outputs.every((node) => node.compressor)).toBe(true) // never straight to the speakers
    })

    it('the message chime is clearly another one: three quick notes, in less than half the time', async () => {
        renderApp()
        await settle()
        await firstClick()
        expect(playToastSound('message')).toBe(true)
        const notesOf = () => played.map((n) => n.freq)
        const message = notesOf()
        const length = Math.max(...played.map((n) => n.end)) - played[0].at
        expect([message.length, length < 0.4]).toEqual([3, true])
        expect(message.every((f) => f >= 800 && f <= 2000) && message[1] < message[0]).toBe(true) // down and up again: the others only go up
        expect(outputs.every((node) => node.compressor)).toBe(true)
        expect(playToastSound('soft')).toBe(false) // one at a time
    })

    it('plays the soft chime for reminder alerts too', async () => {
        renderApp()
        await settle()
        await firstClick()
        act(() => alertFn({ keys: ['soon60:7'], title: '1 hour to kick-off: Barça vs Real Madrid', message: 'Primera Division' }))
        expect(toastTitles()).toEqual(['1 hour to kick-off: Barça vs Real Madrid'])
        expect(chimes()).toEqual(['soft'])
    })

    it('stays silent before the first click or tap: the toast still shows, no AudioContext is made', async () => {
        const errors = vi.spyOn(console, 'error')
        const { push } = renderApp()
        await settle()
        push(row(1))
        expect(toastTitles()).toEqual(['Barça up to 1st'])
        expect(contexts).toHaveLength(0)
        expect(notes).toEqual([])

        await firstClick() // the page is now allowed to play audio
        expect(contexts).toHaveLength(1)
        expect(contexts[0].state).toBe('running')
        expect(errors).not.toHaveBeenCalled()
    })

    it('stays silent with the Notification sound switch off for this user', async () => {
        window.localStorage.setItem('fi-toast-sound:u1', 'off')
        const { push } = renderApp()
        await settle()
        await firstClick()
        push(row(1))
        expect(toastTitles()).toEqual(['Barça up to 1st'])
        expect(notes).toEqual([])
    })

    it('stays silent in a hidden tab, where the OS pop-up keeps its own sound', async () => {
        window.localStorage.setItem('fi-browser-notifications', 'on')
        const { push } = renderApp()
        await settle()
        await firstClick()
        setVisibility('hidden')
        push(row(1))
        expect(shown).toEqual(['Barça up to 1st'])
        expect(toastTitles()).toEqual([])
        expect(notes).toEqual([])
    })

    it('plays at most one chime per 2 seconds, however many toasts arrive', async () => {
        let now = 1_000_000
        vi.spyOn(Date, 'now').mockImplementation(() => now)
        const { push } = renderApp()
        await settle()
        await firstClick()
        push(row(1))
        push(row(2))
        push(row(3))
        expect(toastTitles()).toEqual(['Barça up to 1st', 'Barça up to 2st', 'Barça up to 3st'])
        expect(chimes()).toEqual(['soft'])

        now += SOUND_THROTTLE_MS - 1
        push(row(4))
        expect(chimes()).toEqual(['soft'])

        now += 1
        push(row(5))
        expect(chimes()).toEqual(['soft', 'soft'])
    })

    it('waits while a tour is open: the toasts and one chime come when it closes', async () => {
        const { push } = renderApp()
        await settle()
        await firstClick()
        openTour()
        push(row(1))
        push(row(2))
        expect(toastTitles()).toEqual([])
        expect(notes).toEqual([])
        act(() => closeTour())
        expect(toastTitles()).toEqual(['Barça up to 1st', 'Barça up to 2st'])
        expect(chimes()).toEqual(['soft'])
    })

    it('still shows the OS pop-up at once in a hidden tab while a tour is open', async () => {
        window.localStorage.setItem('fi-browser-notifications', 'on')
        const { push } = renderApp()
        await settle()
        openTour()
        setVisibility('hidden')
        push(row(1))
        expect(shown).toEqual(['Barça up to 1st'])
        act(() => closeTour())
        expect(toastTitles()).toEqual([])
    })

    it('has a Notification sound switch in settings: on by default, a preview when turned on, hidden with pop-ups off', async () => {
        renderApp('/notifications')
        const sound = await screen.findByRole('switch', { name: 'Notification sound' })
        expect(sound.getAttribute('aria-checked')).toBe('true')

        await userEvent.click(sound)
        expect(screen.getByRole('switch', { name: 'Notification sound' }).getAttribute('aria-checked')).toBe('false')
        expect(window.localStorage.getItem('fi-toast-sound:u1')).toBe('off')
        expect(notes).toEqual([]) // no preview when turning it off

        await userEvent.click(screen.getByRole('switch', { name: 'Notification sound' }))
        expect(window.localStorage.getItem('fi-toast-sound:u1')).toBe('on')
        expect(chimes()).toEqual(['soft']) // the preview: that click also unlocked audio

        await userEvent.click(screen.getByRole('switch', { name: 'Pop-up notifications' }))
        expect(screen.queryByRole('switch', { name: 'Notification sound' })).toBeNull()
    })
})
