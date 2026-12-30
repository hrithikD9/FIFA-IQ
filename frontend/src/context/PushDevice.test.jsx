// @vitest-environment jsdom
import React, { useEffect } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DeviceSettings from '../components/notifications/DeviceSettings'
import NotificationSettings from '../components/notifications/NotificationSettings'
import WatchToggle from '../components/football/WatchToggle'
import { ToastProvider } from '../components/ToastContext'
import * as api from '../services/notificationsApi'
import { fetchRole } from '../services/profileApi'
import { supabase } from '../services/supabaseClient'
import { KEY, keyBytes, noPushBrowser, pushBrowser } from '../test/pushBrowser'
import { deviceName, forgetDevice, mayAsk, wasOn } from '../utils/push'
import { AuthProvider } from './AuthContext'
import { NotificationsProvider } from './NotificationsContext'
import { PushDeviceProvider } from './PushDeviceContext'
import { AuthContextObject, useAuth } from './useAuth'
import { useNotifications } from './useNotifications'
import { usePushDevice } from './usePushDevice'
import { WatchedMatchesProvider } from './WatchedMatchesContext'

vi.mock('../components/notifications/WeeklyEmailSettings', () => ({ default: () => null })) // needs a signed-in user; tested on its own
vi.mock('../services/notificationsApi')
vi.mock('../services/profileApi', async (original) => ({ ...(await original()), fetchRole: vi.fn() }))

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
let browser
let server // { key, on, devices, broken }
let nextId

const setUp = (options) => {
    browser = pushBrowser(options)
    nextId = 40
    server = { key: KEY, on: true, devices: [] }
    vi.resetAllMocks()
    api.fetchDevices.mockImplementation(async () => {
        if (server.broken) throw new Error('away')
        return { key: server.key, on: server.on, devices: [...server.devices] }
    })
    api.addDevice.mockImplementation(async (subscription, device) => {
        if (server.refuses) throw Object.assign(new Error(server.refuses), { status: 422 })
        const old = server.devices.find((d) => d.endpoint === subscription.endpoint)
        const id = old?.id ?? nextId++
        if (!old) server.devices.unshift({ id, device, endpoint: subscription.endpoint, created_at: '2026-12-28T10:00:00Z', last_ok_at: null })
        return { id }
    })
    api.removeDevice.mockImplementation(async (id) => void (server.devices = server.devices.filter((d) => d.id !== id)))
    api.turnDeviceOff.mockImplementation(async (endpoint) => void (server.devices = server.devices.filter((d) => d.endpoint !== endpoint)))
    api.turnAllDevicesOff.mockImplementation(async () => void (server.devices = []))
    fetchRole.mockResolvedValue({ role: 'user', can_moderate: false })
    api.fetchNotifications.mockResolvedValue({ notifications: [], unread: 0 })
    api.fetchNotificationPrefs.mockResolvedValue({ prefs: {} })
    api.markNotificationsRead.mockResolvedValue({ unread: 0 })
    api.fetchMyMatches.mockResolvedValue({ matches: [], limit: 20 })
    api.addMyMatch.mockImplementation(async (id) => ({ match: { id } }))
    supabase.auth.getSession.mockResolvedValue({ data: { session: null }, error: null })
    supabase.auth.signOut.mockResolvedValue({ error: null })
    supabase.auth.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } })
}

beforeEach(() => setUp())
afterEach(noPushBrowser)

let push
const Probe = () => {
    const value = usePushDevice()
    useEffect(() => {
        push = value
    })
    return null
}

const show = async (ui = <DeviceSettings />, user = 'ana') => {
    const view = render(
        <MemoryRouter>
            <ToastProvider>
                <PushDeviceProvider key={user} userId={user}>
                    <Probe />
                    {ui}
                </PushDeviceProvider>
            </ToastProvider>
        </MemoryRouter>,
    )
    await act(async () => {})
    return view
}
const toggle = () => screen.getByRole('switch', { name: 'Notifications on this device' })
const isOn = () => toggle().getAttribute('aria-checked') === 'true'
const press = async (element) => {
    fireEvent.click(element)
    await act(async () => {})
}
/** It was turned on here before, by this person. */
const onBefore = (user = 'ana', key = keyBytes()) => {
    browser.permission = 'granted'
    const { endpoint } = browser.subscribeNow(key)
    server.devices = [{ id: 7, device: 'Chrome on Android', endpoint, created_at: '2026-12-20T10:00:00Z', last_ok_at: '2026-12-27T10:00:00Z' }]
    browser.data['fi-push'] = JSON.stringify({ user, id: 7, endpoint })
}

describe('turning it on and off', () => {
    it('asks only after a tap, then it is on and in the list', async () => {
        await show()
        expect(window.Notification.requestPermission).not.toHaveBeenCalled()
        expect(isOn()).toBe(false)
        await press(toggle())
        expect(window.Notification.requestPermission).toHaveBeenCalledTimes(1)
        expect(isOn()).toBe(true)
        expect(browser.pushManager.subscribe.mock.calls[0][0].userVisibleOnly).toBe(true)
        expect([...browser.pushManager.subscribe.mock.calls[0][0].applicationServerKey]).toEqual([...keyBytes()])
        expect(screen.getByRole('list').textContent).toContain('Chrome on Android (this device)')
    })

    it('off: gone from the server and from the browser', async () => {
        onBefore()
        await show()
        expect(isOn()).toBe(true)
        await press(toggle())
        expect(isOn()).toBe(false)
        expect(server.devices).toEqual([])
        expect(browser.subscription).toBeNull()
        expect(browser.data['fi-push']).toBeUndefined()
    })

    it('stays on in the switch if the server couldn’t turn it off', async () => {
        onBefore()
        await show()
        api.turnDeviceOff.mockRejectedValue(new Error('The server is away.'))
        await press(toggle())
        expect(isOn()).toBe(true)
        screen.getByText('The server is away.')
    })

    it('says that it is busy while the browser signs up with its push service', async () => {
        let ready
        browser.pushManager.subscribe.mockImplementation(({ applicationServerKey }) => new Promise((resolve) => (ready = () => resolve(browser.subscribeNow(applicationServerKey)))))
        await show()
        await press(toggle())
        screen.getByText(/Turning on…/)
        expect(toggle().disabled).toBe(true)
        await act(async () => ready())
        expect(screen.queryByText(/Turning on…/)).toBeNull()
        expect(isOn()).toBe(true)
    })

    it('shows that it is being turned on when that was started somewhere else, so that nobody taps it twice', async () => {
        let ready
        browser.pushManager.subscribe.mockImplementation(({ applicationServerKey }) => new Promise((resolve) => (ready = () => resolve(browser.subscribeNow(applicationServerKey)))))
        await show()
        act(() => void push.turnOnAndSay())
        await act(async () => {})
        screen.getByText('Turning on… This can take a moment.')
        expect([toggle().disabled, isOn()]).toEqual([true, false])
        await act(() => push.offer()) // nor is there a question after "Notify me" now
        expect(screen.queryByText(/^Get this on /)).toBeNull()
        await act(async () => ready())
        expect(screen.queryByText(/Turning on…/)).toBeNull()
        expect([toggle().disabled, isOn()]).toEqual([false, true])
    })

    it('says it when the question was closed without an answer', async () => {
        browser.answer = 'default'
        await show()
        await press(toggle())
        expect(isOn()).toBe(false)
        screen.getByText(/got no answer/)
        expect(api.addDevice).not.toHaveBeenCalled()
    })

    it('a push service that we don’t know: the server’s words, and nothing is left behind', async () => {
        server.refuses = 'This browser uses a push service that we don’t know.'
        await show()
        await press(toggle())
        screen.getByText(server.refuses)
        expect(browser.subscription).toBeNull()
        expect(isOn()).toBe(false)
    })
})

describe('the words for each case', () => {
    const cases = [
        ['blocked', { permission: 'denied' }, /Notifications are blocked for this site.*allow notifications and reload/],
        ['an iPhone, not on the home screen', { agent: IPHONE }, /Add to Home Screen/],
    ]
    it.each(cases)('%s', async (_, options, words) => {
        setUp(options)
        await show()
        expect(screen.getByRole('region', { name: 'Notifications on this device' }).textContent).toMatch(words)
        expect(toggle().disabled).toBe(true)
    })

    it('blocked just now', async () => {
        browser.answer = 'denied'
        await show()
        await press(toggle())
        expect(screen.getByRole('region').textContent).toMatch(/blocked for this site/)
        expect(toggle().disabled).toBe(true)
    })

    it('not supported', async () => {
        delete window.PushManager
        await show()
        expect(screen.getByRole('region').textContent).toMatch(/This browser can’t do this/)
    })

    it('an iPhone that is too old, on the home screen', async () => {
        setUp({ agent: IPHONE })
        delete window.PushManager
        window.navigator.standalone = true
        await show()
        delete window.navigator.standalone
        expect(screen.getByRole('region').textContent).toMatch(/16\.4 or later/)
    })

    it('the keys are missing on the server', async () => {
        server.key = null
        await show()
        expect(screen.getByRole('region').textContent).toMatch(/Phone notifications aren’t ready yet/)
        expect(toggle().disabled).toBe(true)
    })

    it('switched off for everyone', async () => {
        server.on = false
        await show()
        screen.getByText(/switched off for everyone at the moment/)
    })

    it('Brave without Google’s push services, and another browser that refuses', async () => {
        browser.refuses = new DOMException('Registration failed - push service error', 'AbortError')
        await show()
        await press(toggle())
        screen.getByText(/This browser refused/)
        navigator.brave = {}
        await press(toggle())
        screen.getByText(/Brave refused.*Use Google services for push messaging/)
        expect(isOn()).toBe(false)
    })

    it('the server doesn’t answer: try again', async () => {
        server.broken = true
        await show()
        expect(toggle().disabled).toBe(true)
        server.broken = false
        await press(screen.getByRole('button', { name: 'Try again' }))
        expect(toggle().disabled).toBe(false)
    })
})

describe('the list and the test', () => {
    it('removes another device, and this one like the switch', async () => {
        onBefore()
        server.devices.push({ id: 3, device: 'Firefox on Linux', endpoint: 'x', created_at: '2026-12-01T10:00:00Z', last_ok_at: null })
        await show()
        await press(screen.getByRole('button', { name: 'Remove Firefox on Linux' }))
        expect(api.removeDevice).toHaveBeenCalledWith(3)
        expect(isOn()).toBe(true)
        await press(screen.getByRole('button', { name: 'Remove Chrome on Android, this device' }))
        expect(isOn()).toBe(false)
        expect(browser.subscription).toBeNull()
        expect(screen.queryByRole('list')).toBeNull()
    })

    it('sends a test to this device, and says what went wrong', async () => {
        onBefore()
        await show(<DeviceSettings canTest />)
        await press(screen.getByRole('button', { name: 'Send a test' }))
        expect(api.testDevice).toHaveBeenCalledWith(7)
        screen.getByText(/Sent\./)
        api.testDevice.mockRejectedValue(new Error('The push service of Google refused a notification (400).'))
        await press(screen.getByRole('button', { name: 'Send a test' }))
        screen.getByText(/refused a notification/)
        expect(isOn()).toBe(true)
        api.testDevice.mockRejectedValue(Object.assign(new Error('This device can’t be reached any more. Turn its notifications on again.'), { status: 410 }))
        await press(screen.getByRole('button', { name: 'Send a test' }))
        screen.getByText(/can’t be reached/)
        expect(isOn()).toBe(false)
        expect(browser.subscription).toBeNull()
    })

    it.each([
        ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0 Safari/537.36 Edg/143.0', 'Edge on Windows'],
        ['Mozilla/5.0 (X11; Linux x86_64; rv:150.0) Gecko/20100101 Firefox/150.0', 'Firefox on Linux'],
        ['Mozilla/5.0 (Linux; Android 14) SamsungBrowser/28.0 Chrome/130.0 Mobile Safari/537.36', 'Samsung Internet on Android'],
        ['Mozilla/5.0 (X11; CrOS x86_64 16000) Chrome/143.0 Safari/537.36', 'Chrome on ChromeOS'],
        ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.0 Safari/605.1.15', 'Safari on Mac'],
        [IPHONE.replace(' Safari/604.1', ''), 'Safari on iPhone'],
    ])('%s', (agent, name) => {
        setUp({ agent })
        expect(deviceName()).toBe(name)
    })
})

describe('when the site opens', () => {
    const start = (user) => show(null, user)

    it('asks the server for nothing if it was never on here', async () => {
        await start()
        expect(api.fetchDevices).not.toHaveBeenCalled()
        expect(push.active).toBe(false)
    })

    it('is still on, without registering again', async () => {
        onBefore()
        await start()
        expect(push).toMatchObject({ id: 7, active: true })
        expect(api.addDevice).not.toHaveBeenCalled()
    })

    it('someone else has signed in here: it is off, and nothing for the one before arrives any more', async () => {
        onBefore('ana')
        server.devices = [] // Ben's list
        await start('ben')
        expect(api.addDevice).not.toHaveBeenCalled()
        expect(browser.subscription).toBeNull()
        expect(browser.data['fi-push']).toBeUndefined()
        expect(push.active).toBe(false)
    })

    it('it was removed from the list on another device: off here too, and not added again', async () => {
        onBefore()
        server.devices = []
        await start()
        expect(api.addDevice).not.toHaveBeenCalled()
        expect(browser.subscription).toBeNull()
        expect(push.active).toBe(false)
    })

    it('the browser has a new address, or our keys have changed: it is registered again', async () => {
        onBefore()
        browser.subscribeNow(keyBytes(), 'https://fcm.googleapis.com/fcm/send/new')
        await start()
        expect(server.devices[0].endpoint).toBe('https://fcm.googleapis.com/fcm/send/new')
        expect(push.active).toBe(true)
    })

    it('our keys have changed', async () => {
        onBefore('ana', new Uint8Array(65))
        await start()
        expect(browser.unsubscribed).toBe(1)
        expect([...new Uint8Array(browser.subscription.options.applicationServerKey)]).toEqual([...keyBytes()])
        expect(push.active).toBe(true)
    })

    it('the browser has lost it: it is made again, but not for another person', async () => {
        onBefore()
        browser.subscription = null
        await start()
        expect(push.active).toBe(true)
        browser.subscription = null
        await start('ben')
        expect(push.active).toBe(false)
    })

    it('the permission was taken back: off', async () => {
        onBefore()
        browser.permission = 'denied'
        await start()
        expect(server.devices).toEqual([])
        expect(push.active).toBe(false)
    })

    it('the keys are missing now: nothing is lost', async () => {
        onBefore()
        server.key = null
        await start()
        expect(push.active).toBe(false)
        expect(browser.subscription).not.toBeNull()
        expect(server.devices).toHaveLength(1)
    })
})

describe('signing out', () => {
    let auth
    const Grab = () => {
        const value = useAuth()
        useEffect(() => {
            auth = value
        })
        return null
    }
    const signedIn = async () => {
        render(<AuthProvider><Grab /></AuthProvider>)
        await act(async () => {})
    }

    it('removes this device first, while the server still knows who asks', async () => {
        onBefore()
        await signedIn()
        supabase.auth.signOut.mockImplementation(async () => {
            expect(server.devices).toEqual([])
            return { error: null }
        })
        await act(() => auth.signOut())
        expect(supabase.auth.signOut).toHaveBeenCalled()
        expect(browser.subscription).toBeNull()
    })

    it('everywhere: all of them', async () => {
        onBefore()
        await signedIn()
        await act(() => auth.signOut({ scope: 'global' }))
        expect(api.turnAllDevicesOff).toHaveBeenCalled()
        expect(browser.subscription).toBeNull()
    })

    it('remembers for this person that it was on, but not after signing out everywhere', async () => {
        const session = { user: { id: 'ana', email: 'ana@example.com' } }
        supabase.auth.getSession.mockResolvedValue({ data: { session }, error: null })
        supabase.auth.getUser.mockResolvedValue({ data: { user: session.user }, error: null })
        api.turnDeviceOff.mockResolvedValue({ removed: true })
        onBefore()
        await signedIn()
        await act(() => auth.signOut())
        expect(wasOn('ana')).toBe(true)
        await act(() => auth.signOut({ scope: 'global' }))
        expect(wasOn('ana')).toBe(false)
    })

    it('works without the server, and doesn’t wait long', async () => {
        onBefore()
        await signedIn()
        api.turnDeviceOff.mockRejectedValue(new Error('away'))
        await act(() => auth.signOut())
        expect(browser.subscription).toBeNull()
        onBefore()
        vi.useFakeTimers()
        api.turnDeviceOff.mockReturnValue(new Promise(() => {}))
        const done = vi.fn()
        forgetDevice('ana', false).then(done)
        await vi.advanceTimersByTimeAsync(3100)
        vi.useRealTimers()
        expect(done).toHaveBeenCalled()
        expect(browser.subscription).toBeNull()
    })

    it('done on another device: off here as well', async () => {
        onBefore()
        await signedIn()
        await act(async () => supabase.auth.onAuthStateChange.mock.calls[0][0]('INITIAL_SESSION', null))
        expect(browser.subscription).not.toBeNull() // also when there is no network
        await act(async () => supabase.auth.onAuthStateChange.mock.calls[0][0]('SIGNED_OUT', null))
        await waitFor(() => expect(browser.subscription).toBeNull())
    })

    it('without a device it asks the server for nothing', async () => {
        await signedIn()
        await act(() => auth.signOut())
        expect(api.turnDeviceOff).not.toHaveBeenCalled()
    })
})

describe('the small invitation after "Notify me"', () => {
    const match = (id) => ({ id, status: 'scheduled', utc_date: '2027-01-01T20:00:00Z', home_team: { id: 1 }, away_team: { id: 2 } })
    const matches = (
        <WatchedMatchesProvider userId="ana">
            <WatchToggle match={match(1)} />
            <WatchToggle match={match(2)} />
        </WatchedMatchesProvider>
    )
    const notify = (i) => press(screen.getAllByRole('button', { name: 'Notify me about this match' })[i])
    const question = () => screen.queryByText(/^Get this on /)

    it('asks once, and "Turn on" turns it on', async () => {
        await show(matches)
        await notify(0)
        expect(question()).not.toBeNull()
        expect(window.Notification.requestPermission).not.toHaveBeenCalled()
        await press(screen.getByRole('button', { name: 'Turn on' }))
        expect(push.active).toBe(true)
        screen.getByText('Notifications are on for this device')
        await notify(1)
        expect(question()).toBeNull()
    })

    it.each([
        ['your phone', 'an Android phone', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36'],
        ['your phone', 'Firefox on an Android phone', 'Mozilla/5.0 (Android 14; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0'],
        ['your phone', 'an iPhone', IPHONE, true],
        ['this device', 'an Android tablet', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'],
        ['this device', 'Firefox on an Android tablet', 'Mozilla/5.0 (Android 14; Tablet; rv:146.0) Gecko/146.0 Firefox/146.0'],
        ['this device', 'an iPad', IPHONE.replace('iPhone; CPU iPhone OS', 'iPad; CPU OS'), true],
        ['this device', 'a computer', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'],
    ])('says "%s" on %s', async (where, _, agent, homeScreen = false) => {
        setUp({ agent })
        if (homeScreen) navigator.standalone = true
        try {
            await show(matches)
            await notify(0)
            expect(question().textContent).toBe(`Get this on ${where}, even when the site is closed?`)
        } finally {
            delete navigator.standalone
        }
    })

    it('"Not now": not again for 30 days', async () => {
        await show(matches)
        await notify(0)
        await press(screen.getByRole('button', { name: 'Not now' }))
        await notify(1)
        expect(question()).toBeNull()
        const day = 24 * 3_600_000
        expect(mayAsk('ana', Date.now() + 29.9 * day)).toBe(false)
        expect(mayAsk('ana', Date.now() + 30.1 * day)).toBe(true)
    })

    it.each([
        ['it is on already', () => onBefore()],
        ['blocked', () => (browser.permission = 'denied')],
        ['not supported', () => delete window.PushManager],
        ['the keys are missing', () => (server.key = null)],
        ['switched off for everyone', () => (server.on = false)],
    ])('not if %s', async (_, prepare) => {
        prepare()
        await show(matches)
        await notify(0)
        expect(question()).toBeNull()
        expect(browser.data['fi-push-asked']).toBeUndefined()
    })

    it('not when it is turned off, nor when it couldn’t be saved', async () => {
        api.addMyMatch.mockRejectedValueOnce(new Error('away'))
        await show(matches)
        await notify(0)
        expect(question()).toBeNull()
    })
})

describe('the page and a tapped notification', () => {
    const row = (id, more) => ({ id, kind: 'result', title: `Row ${id}`, body: '', link: '/results/501', image: null, data: {}, created_at: '2026-12-28T10:00:00Z', read_at: null, ...more })
    const Where = () => {
        const { pathname, search, hash } = useLocation()
        const { notice } = useNotifications()
        return <p data-testid="where">{`${pathname}${search}${hash} box:${notice?.id ?? 'none'}`}</p>
    }
    const app = async (path = '/dashboard', ui = null) => {
        render(
            <MemoryRouter initialEntries={[path]}>
                <ToastProvider>
                    <PushDeviceProvider userId="ana">
                        <NotificationsProvider>
                            <Where />
                            <Routes>
                                <Route path="*" element={<AuthContextObject.Provider value={{ user: { id: 'ana' } }}>{ui}</AuthContextObject.Provider>} />
                            </Routes>
                        </NotificationsProvider>
                    </PushDeviceProvider>
                </ToastProvider>
            </MemoryRouter>,
        )
        await act(async () => {})
    }
    const where = () => screen.getByTestId('where').textContent

    it('marks it as read, and the address is as always', async () => {
        api.fetchNotifications.mockResolvedValue({ notifications: [row(5)], unread: 1 })
        await app('/results/501?comment=4&notification=5#c')
        expect(where()).toBe('/results/501?comment=4#c box:none')
        expect(api.markNotificationsRead).toHaveBeenCalledWith([5])
    })

    it.each([
        ['a notice', { kind: 'account', link: null }],
        ['an announcement', { kind: 'announcement', link: null }],
        ['an invitation', { kind: 'community_invite', link: '/community', data: { club_id: 81 } }],
        ['an invitation to a match room', { kind: 'community_match_invite', data: { room_id: 12 } }],
    ])('%s opens its box', async (_, more) => {
        api.fetchNotifications.mockResolvedValue({ notifications: [row(6, more)], unread: 1 })
        await app('/notifications?notification=6')
        expect(where()).toBe('/notifications box:6')
    })

    it('one that isn’t there any more, or nonsense, only opens the page', async () => {
        await app('/notifications?notification=99')
        expect(where()).toBe('/notifications box:none')
    })

    it('goes there in the open window when the service worker asks', async () => {
        api.fetchNotifications.mockResolvedValue({ notifications: [row(5)], unread: 1 })
        await app()
        const port = { postMessage: vi.fn() }
        await act(async () => browser.listeners.forEach((fn) => fn({ data: { type: 'fifa-iq-open', path: '/results/501?notification=5', id: 5 }, ports: [port] })))
        expect(where()).toBe('/results/501 box:none')
        expect(port.postMessage).toHaveBeenCalled()
        await act(async () => browser.listeners.forEach((fn) => fn({ data: { type: 'something else', path: '/x' }, ports: [] })))
        expect(where()).toBe('/results/501 box:none')
    })

    it.each([
        ['a moderator', async () => ({ role: 'moderator', can_moderate: true }), true],
        ['an admin', async () => ({ role: 'admin', can_moderate: true }), true],
        ['everyone else', async () => ({ role: 'user', can_moderate: false }), false],
        ['while the role is loading', () => new Promise(() => {}), false],
        ['if the role can’t be loaded', async () => Promise.reject(new Error('away')), false],
    ])('the test buttons: %s', async (_, role, shown) => {
        onBefore()
        fetchRole.mockImplementation(role)
        await app('/notifications', <NotificationSettings />)
        expect(fetchRole).toHaveBeenCalledTimes(1)
        expect(isOn()).toBe(true)
        expect(screen.getByRole('list').textContent).toContain('Chrome on Android (this device)')
        expect(screen.queryAllByRole('button', { name: /^Send a test/ }).map((b) => b.textContent.trim())).toEqual(shown ? ['Send a test', 'Send a test notification'] : [])
        // Nothing is left of the line below the types.
        const settings = document.getElementById('settings')
        expect(settings.lastElementChild === screen.getByRole('region', { name: 'Notification types' })).toBe(!shown)
    })

    it('push on: the browser pop-ups don’t come as well', async () => {
        const popups = []
        const make = (permission) => {
            window.Notification = class {
                static permission = permission
                constructor(title) {
                    popups.push(title)
                }
            }
        }
        const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
        const arrive = async (id) => {
            api.fetchNotifications.mockResolvedValue({ notifications: [row(id)], unread: 1 })
            hidden.mockReturnValue('visible')
            fireEvent(document, new Event('visibilitychange'))
            hidden.mockReturnValue('hidden')
            await act(async () => {})
        }
        browser.data['fi-browser-notifications'] = 'on'
        make('granted')
        await app('/dashboard', <NotificationSettings />)
        await waitFor(() => expect(api.fetchNotifications).toHaveBeenCalled())
        await arrive(10)
        expect(popups).toEqual(['Row 10'])
        await press(screen.getByRole('switch', { name: 'Browser pop-ups' })) // off and on: it can be changed
        await press(screen.getByRole('switch', { name: 'Browser pop-ups' }))
        window.Notification.requestPermission = async () => 'granted'
        await press(toggle())
        expect(isOn()).toBe(true)
        const old = screen.getByRole('switch', { name: 'Browser pop-ups' })
        expect(old.disabled && old.getAttribute('aria-checked') === 'false').toBe(true)
        await arrive(11)
        expect(popups).toEqual(['Row 10'])
        hidden.mockRestore()
        within(screen.getByRole('region', { name: 'Browser pop-ups' })).getByText(/Not needed while/)
    })
})
