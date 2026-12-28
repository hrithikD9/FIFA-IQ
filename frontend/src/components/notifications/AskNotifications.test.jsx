// @vitest-environment jsdom
import React, { useEffect } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PushDeviceProvider } from '../../context/PushDeviceContext'
import { NotificationsContextObject } from '../../context/useNotifications'
import { usePushDevice } from '../../context/usePushDevice'
import * as api from '../../services/notificationsApi'
import { KEY, keyBytes, noPushBrowser, pushBrowser } from '../../test/pushBrowser'
import { setLookingForInvitation } from '../../utils/invitationGate'
import { dropSubscription, forgetDevice } from '../../utils/push'
import { closeTour, openTour } from '../../utils/tourGate'
import { ToastProvider } from '../ToastContext'
import { useToast } from '../useToast'
import AskNotifications from './AskNotifications'

vi.mock('../../services/notificationsApi')

const DAY = 24 * 3_600_000
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
const LAPTOP = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'
const BARCA = { id: 81, name: 'FC Barcelona', short_name: 'Barça', league: 'Primera Division' }
let browser
let server
let push
let toast
let nextId

const setUp = (options) => {
    browser = pushBrowser(options)
    server = { key: KEY, on: true, ask: true, devices: [] }
    nextId = 40
    vi.resetAllMocks()
    api.fetchDevices.mockImplementation(async () => ({ ...server, devices: [...server.devices] }))
    api.addDevice.mockImplementation(async (subscription, device) => {
        const id = nextId++
        server.devices.unshift({ id, device, endpoint: subscription.endpoint, created_at: '2026-12-28T10:00:00Z', last_ok_at: null })
        return { id }
    })
    api.turnDeviceOff.mockImplementation(async (endpoint) => {
        const before = server.devices.length
        server.devices = server.devices.filter((d) => d.endpoint !== endpoint)
        return { removed: server.devices.length < before }
    })
    api.turnAllDevicesOff.mockImplementation(async () => void (server.devices = []))
}

const proto = window.HTMLDialogElement.prototype
beforeEach(async () => {
    await dropSubscription() // what a test before has left running
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], now: new Date('2026-12-28T18:00:00Z') })
    setUp()
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    // jsdom has neither; the browser's own part (focus kept inside, Escape) is checked in Chromium.
    proto.showModal = vi.fn(function showModal() {
        this.open = true
    })
    proto.close = function close() {
        if (!this.open) return
        this.open = false
        this.dispatchEvent(new Event('close'))
    }
})
afterEach(() => {
    cleanup()
    vi.useRealTimers()
    noPushBrowser()
    delete document.visibilityState
    delete proto.showModal
    delete proto.close
    setLookingForInvitation(false)
    closeTour()
})

const Probe = () => {
    const device = usePushDevice()
    const toasts = useToast()
    useEffect(() => {
        push = device
        toast = toasts
    })
    return null
}
const Page = ({ id, club, community, notice, extra, stub, frame }) => (
    <MemoryRouter>
        <ToastProvider>
            <PushDeviceProvider key={`${id}${frame}`} userId={stub ? undefined : id}>
                <NotificationsContextObject.Provider value={{ notice, community }}>
                    <Probe />
                    <AskNotifications key={id} user={{ id, favoriteClub: club }} />
                    {extra}
                </NotificationsContextObject.Provider>
            </PushDeviceProvider>
        </ToastProvider>
    </MemoryRouter>
)
/** In small steps: React draws only after each act(). */
const wait = async (ms) => {
    await act(() => vi.advanceTimersByTimeAsync(0))
    for (let left = ms; left > 0; left -= 100) await act(() => vi.advanceTimersByTimeAsync(Math.min(left, 100)))
}
/** The browser takes its time at its push service. Returns what ends that. */
const slowBrowser = () => {
    let ready
    browser.pushManager.subscribe.mockImplementation(({ applicationServerKey }) => new Promise((resolve) => (ready = () => resolve(browser.subscribeNow(applicationServerKey)))))
    return () => ready()
}
let visits = 0
/** A new page load for this person: the turn of whoever was there before ends with someone else's. */
const open = async (id = 'ana', { ms = 5000, club = BARCA, community = true, ...rest } = {}) => {
    cleanup()
    const stub = render(<Page stub id={`other-${++visits}`} notice={{ id: 1 }} />)
    await wait(600)
    stub.unmount()
    const props = { id, club, community, notice: null, ...rest }
    const view = render(<Page {...props} />)
    await wait(ms)
    return { ...view, change: (more) => view.rerender(<Page {...props} {...more} />) }
}
const box = () => screen.queryByRole('dialog', { name: /Never miss a/ })
const press = async (name) => {
    fireEvent.click(screen.getByRole('button', { name }))
    await wait(0)
}
const later = (days) => vi.setSystemTime(Date.now() + days * DAY)

describe('the box', () => {
    it('on a phone, with a club, for someone who can see Community', async () => {
        await open()
        expect(box().querySelector('h2').textContent).toBe('Never miss a Barça goal')
        expect(box().textContent).toContain('Get it on this phone, even when FIFA-IQ is closed.')
        expect(box().textContent).toContain('⚽ GOAL! Barça 2–1 VisitorsBarça scored · La Liga')
        expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Goals and results of your club', 'Reminders before kick-off', 'When someone mentions you'])
        expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Turn on notifications', 'Not now'])
        expect(box().textContent).toContain('You can change this any time.')
        expect(document.activeElement).toBe(box().querySelector('h2')) // a key pressed now answers nothing
        expect(proto.showModal).toHaveBeenCalledTimes(1)
    })

    it('without a club, on a computer, without Community', async () => {
        setUp({ agent: LAPTOP })
        await open('ana', { club: null, community: false })
        expect(box().querySelector('h2').textContent).toBe('Never miss a goal')
        expect(box().textContent).toContain('Get it on this device, even when FIFA-IQ is closed.')
        expect(box().textContent).toContain('⚽ GOAL! Your team 2–1 VisitorsYour team scored')
        expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Goals and results of teams you follow', 'Reminders before kick-off'])
    })

    it.each([
        ['Arsenal', 'an'],
        ['RB Leipzig', 'an'],
        ['PSG', 'a'],
        ['Union Berlin', 'a'],
        ['Atleti', 'an'],
        ['Man City', 'a'],
    ])('%s: "%s"', async (name, article) => {
        await open('ana', { club: { id: 1, name, short_name: name } })
        expect(box().querySelector('h2').textContent).toBe(`Never miss ${article} ${name} goal`)
    })

    it('has the goal of the goal card, without its word', async () => {
        await open()
        const svg = box().querySelector('svg')
        expect(svg.getAttribute('viewBox')).toBe('301 22 826 450')
        expect(svg.querySelector('.goal-ball')).not.toBeNull()
        expect(svg.querySelector('text')).toBeNull()
    })
})

describe('turning it on', () => {
    it('the browser asks only after the tap, with a hint behind it; after "Allow" the box closes and it goes on without it', async () => {
        let answer
        window.Notification.requestPermission = vi.fn(() => new Promise((resolve) => (answer = () => resolve((browser.permission = 'granted')))))
        const ready = slowBrowser()
        await open()
        expect(window.Notification.requestPermission).not.toHaveBeenCalled()
        await press('Turn on notifications')
        expect(window.Notification.requestPermission).toHaveBeenCalledTimes(1)
        expect(screen.getByRole('dialog', { name: 'One more tap' }).textContent).toContain('Your browser asks too. Choose “Allow”.')
        expect(document.activeElement.textContent).toBe('One more tap')
        await wait(20_000)
        screen.getByRole('dialog', { name: 'One more tap' }) // as long as the question is open
        expect(screen.queryByText('Turning on notifications…')).toBeNull()
        await act(async () => answer())
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(document.body.style.overflow).toBe('') // the page scrolls again
        screen.getByText('Turning on notifications…')
        screen.getByText('You can carry on. This can take a moment.')
        expect([push.turning, push.active]).toEqual([true, false])
        await act(async () => ready())
        expect(screen.queryByText('Turning on notifications…')).toBeNull()
        screen.getByText('Notifications are on for this device')
        expect([push.turning, push.active]).toEqual([false, true])
    })

    it('the browser has allowed it before: the box closes at once', async () => {
        browser.permission = 'granted'
        slowBrowser()
        await open()
        await press('Turn on notifications')
        expect(screen.queryByRole('dialog')).toBeNull()
        screen.getByText('Turning on notifications…')
    })

    it('the toast doesn’t stay for the whole time', async () => {
        slowBrowser()
        await open()
        await press('Turn on notifications')
        await wait(5000)
        expect(screen.queryByText('Turning on notifications…')).toBeNull()
        expect(push.turning).toBe(true)
    })

    it.each([
        ['blocked', () => (browser.answer = 'denied'), 'Notifications are blocked'],
        ['no answer', () => (browser.answer = 'default'), /got no answer/],
        ['refused', () => (browser.refuses = new DOMException('no', 'AbortError')), /This browser refused/],
        ['Brave', () => ((browser.refuses = new DOMException('no', 'AbortError')), (navigator.brave = {})), /Brave refused/],
    ])('%s: the words from before', async (_, prepare, words) => {
        prepare()
        await open()
        await press('Turn on notifications')
        expect(screen.queryByRole('dialog')).toBeNull()
        screen.getByText(words)
        expect(screen.queryByText('Turning on notifications…')).toBeNull()
        expect(push.active).toBe(false)
        expect(browser.data['fi-push']).toBeUndefined() // that is the end of it
    })

    it('a question that the browser hides behind a small icon: the hint can be closed, and an answer still counts', async () => {
        let answer
        window.Notification.requestPermission = vi.fn(() => new Promise((resolve) => (answer = () => resolve((browser.permission = 'granted')))))
        await open()
        await press('Turn on notifications')
        expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
        await wait(8000)
        await press('Close')
        expect(screen.queryByRole('dialog')).toBeNull()
        await act(async () => answer())
        screen.getByText('Notifications are on for this device')
    })

    it('started a second time meanwhile, from an older toast: it is done once', async () => {
        const ready = slowBrowser()
        await open()
        await press('Turn on notifications')
        act(() => void push.turnOnAndSay())
        await wait(0)
        await act(async () => ready())
        expect(browser.pushManager.subscribe).toHaveBeenCalledTimes(1)
        expect([push.active, server.devices.length]).toEqual([true, 1])
    })

    it('they sign out meanwhile and someone else signs in: no word about it', async () => {
        const ready = slowBrowser()
        const view = await open()
        await press('Turn on notifications')
        await act(() => forgetDevice('ana', false))
        view.change({ id: 'ben' })
        await act(async () => ready())
        await wait(500)
        expect(document.querySelector('[data-toast]')).toBeNull()
        expect([push.turning, push.active, server.devices.length]).toEqual([false, false, 0])
    })

    it('it goes on when the frame of the page is built again, and is on there', async () => {
        const ready = slowBrowser()
        const view = await open()
        await press('Turn on notifications')
        view.change({ frame: 2 })
        await wait(500)
        expect(push.turning).toBe(true)
        expect(browser.pushManager.subscribe).toHaveBeenCalledTimes(1)
        await act(async () => ready())
        await wait(100)
        expect([push.turning, push.active]).toEqual([false, true])
        expect(server.devices).toHaveLength(1)
        screen.getByText('Notifications are on for this device')
    })
})

describe('the site is closed before it is on', () => {
    const started = async (id = 'ana') => {
        slowBrowser()
        await open(id)
        await press('Turn on notifications')
        expect(push.turning).toBe(true)
        // What a page load leaves: only what the browser has stored.
        cleanup()
        const kept = { ...browser.data }
        await dropSubscription()
        Object.assign(browser.data, kept)
        browser.pushManager.subscribe.mockImplementation(async ({ applicationServerKey }) => browser.subscribeNow(applicationServerKey))
    }

    it('the next visit finishes it, without asking, and says so', async () => {
        await started()
        await open('ana', { ms: 100 })
        expect(push.active).toBe(true)
        expect(server.devices).toHaveLength(1)
        screen.getByText('Notifications are on for this device')
        await wait(10_000)
        expect(box()).toBeNull()
        expect(window.Notification.requestPermission).toHaveBeenCalledTimes(1)
        await open('ana', { ms: 100 })
        expect(screen.queryByText('Notifications are on for this device')).toBeNull() // only once
        expect(push.active).toBe(true)
    })

    it('it shows meanwhile, and nobody is asked', async () => {
        await started()
        const ready = slowBrowser()
        await open('ana', { ms: 20_000 })
        expect([push.turning, push.active, box()]).toEqual([true, false, null])
        await act(async () => ready())
        expect(push.active).toBe(true)
    })

    it('never for a different account, and not for the first one after that either', async () => {
        await started()
        await open('ben')
        expect([push.active, server.devices]).toEqual([false, []])
        expect(box()).not.toBeNull()
        await open('ana', { ms: 100 })
        expect(push.active).toBe(false)
    })

    it('they sign out: finished when they are back', async () => {
        await started()
        await act(() => forgetDevice('ana', false))
        await open('ana', { ms: 100 })
        expect(push.active).toBe(true)
    })

    it.each([
        ['signed out of all devices', () => forgetDevice('ana', true)],
        ['signed out on another device', () => dropSubscription()], // what AuthContext does then
        ['turned off by hand', () => push.turnOff()],
        ['taken back the permission', () => (browser.permission = 'default')],
    ])('not if they have %s meanwhile', async (_, change) => {
        await started()
        await act(async () => void (await change()))
        await open('ana', { ms: 100 })
        expect(push.active).toBe(false)
        browser.permission = 'granted'
        await open('ana', { ms: 100 })
        expect(push.active).toBe(false)
    })

    it('the browser refuses then: it says so, and that is the end of it', async () => {
        await started()
        browser.pushManager.subscribe.mockRejectedValue(new DOMException('no', 'AbortError'))
        await open('ana', { ms: 100 })
        screen.getByText(/This browser refused/)
        expect(browser.data['fi-push']).toBeUndefined()
    })
})

describe('no answer from the server while it is being turned on', () => {
    it('it says so, and the next visit does it', async () => {
        api.addDevice.mockRejectedValueOnce(new TypeError('Failed to fetch'))
        await open()
        await press('Turn on notifications')
        screen.getByText('The server didn’t answer. Your next visit tries again by itself.')
        expect(push.active).toBe(false)
        await open('ana', { ms: 100 })
        expect(push.active).toBe(true)
    })

    it('a “no” from it is the end', async () => {
        api.addDevice.mockRejectedValueOnce(Object.assign(new Error('This address can’t be used.'), { status: 422 }))
        await open()
        await press('Turn on notifications')
        screen.getByText('This address can’t be used.')
        await open('ana', { ms: 100 })
        expect(push.active).toBe(false)
    })
})

describe('when it comes', () => {
    it('a few quiet seconds after the page has loaded', async () => {
        const Loading = <div data-loading aria-hidden="true" />
        const view = await open('ana', { ms: 10_000, extra: Loading })
        expect(box()).toBeNull()
        view.change({ extra: null })
        await wait(2400)
        expect(box()).toBeNull()
        await wait(700)
        expect(box()).not.toBeNull()
    })

    it.each([
        ['this device is on already', () => ((browser.permission = 'granted'), browser.subscribeNow(keyBytes()), (browser.data['fi-push'] = JSON.stringify({ user: 'ana', id: 7, endpoint: browser.subscription.endpoint })), (server.devices = [{ id: 7 }]))],
        ['blocked', () => (browser.permission = 'denied')],
        ['not supported', () => delete window.PushManager],
        ['an iPhone outside the home screen', () => setUp({ agent: IPHONE })],
        ['the keys are missing', () => (server.key = null)],
        ['switched off for everyone', () => (server.on = false)],
        ['the question is switched off', () => (server.ask = false)],
        ['a server from before', () => delete server.ask],
        ['the server doesn’t answer', () => api.fetchDevices.mockRejectedValue(new Error('away'))],
        ['nothing can be remembered', () => (window.localStorage.setItem = () => { throw new Error('blocked') })],
    ])('not if %s', async (_, prepare) => {
        prepare()
        await open('ana', { ms: 20_000 })
        expect(box()).toBeNull()
    })

    it('on an iPhone from the home screen', async () => {
        setUp({ agent: IPHONE })
        navigator.standalone = true
        await open()
        delete navigator.standalone
        expect(box().textContent).toContain('on this phone')
    })

    it('not while it is still being found out whether it is on', async () => {
        browser.permission = 'granted'
        browser.subscribeNow(keyBytes(), 'https://fcm.googleapis.com/fcm/send/new')
        browser.data['fi-push'] = JSON.stringify({ user: 'ana', id: 7, endpoint: 'https://fcm.googleapis.com/fcm/send/old' })
        let saved
        api.addDevice.mockReturnValue(new Promise((resolve) => (saved = () => resolve({ id: 8 }))))
        await open('ana', { ms: 15_000 })
        expect(box()).toBeNull()
        await act(async () => saved())
        await wait(10_000)
        expect([push.id, box()]).toEqual([8, null])
    })

    const Goal = () => {
        const { push: show } = useToast()
        useEffect(() => {
            show({ title: 'GOAL!', duration: 1000, goal: { home: { name: 'Barça' }, away: { name: 'Real' }, score: [1, 0], scored: 'home' } })
        }, [show])
        return null
    }
    it.each([
        ['a notice or an invitation', { notice: { id: 3 } }],
        ['a goal', { extra: <Goal /> }],
    ])('not on top of %s, nor after it: at the next visit', async (_, props) => {
        const view = await open('ana', { ms: 600, ...props })
        view.change({ notice: null, extra: null })
        await wait(20_000)
        expect(box()).toBeNull()
        expect(browser.data['fi-push-ask:ana']).toBeUndefined() // it doesn't count
        await open()
        expect(box()).not.toBeNull()
    })

    it.each([
        ['the bell or a dialog', <div role="dialog" />],
        ['a question', <div role="alertdialog" />],
        ['a menu', <div role="menu" />],
        ['a search list', <div role="listbox" />],
    ])('someone has opened %s: it waits, and comes 3 quiet seconds after that is closed', async (_, extra) => {
        const view = await open('ana', { ms: 1000 })
        view.change({ extra })
        await wait(60_000)
        expect(box()).toBeNull()
        view.change({ extra: null })
        await wait(2400)
        expect(box()).toBeNull()
        await wait(700)
        expect(box()).not.toBeNull()
    })

    it('they open something just while the server is asked: it waits too', async () => {
        let answer
        api.fetchDevices.mockReturnValueOnce(new Promise((resolve) => (answer = () => resolve({ ...server }))))
        const view = await open('ana', { ms: 4000 })
        view.change({ extra: <div role="dialog" /> })
        await wait(1000)
        await act(async () => answer())
        await wait(5000)
        expect(box()).toBeNull()
        view.change({ extra: null })
        await wait(3100)
        expect(box()).not.toBeNull()
        expect(api.fetchDevices).toHaveBeenCalledTimes(1)
    })

    it('an error that stays on the page, such as "Access Denied", holds it up only for a moment', async () => {
        const view = await open('ana', { ms: 7000, extra: <p role="alert">Access Denied</p> })
        expect(box()).toBeNull()
        view.change({ extra: <div role="alert">Another one</div> })
        await wait(7000)
        expect(box()).toBeNull()
        await wait(1500)
        expect(box()).not.toBeNull()
    })

    it('the server didn’t answer: it asks again half a minute later', async () => {
        api.fetchDevices.mockRejectedValueOnce(new Error('away'))
        await open('ana', { ms: 30_000 })
        expect([box(), api.fetchDevices.mock.calls.length]).toEqual([null, 1])
        await wait(7000)
        expect(box()).not.toBeNull()
    })

    it('not after a tour', async () => {
        openTour()
        await open('ana', { ms: 600 })
        closeTour()
        await wait(20_000)
        expect(box()).toBeNull()
    })

    it('waits while an invitation may still come, a field has the focus, or a toast is there', async () => {
        setLookingForInvitation(true)
        const view = await open('ana', { ms: 10_000, extra: <input aria-label="Search" /> })
        expect(box()).toBeNull()
        setLookingForInvitation(false)
        screen.getByLabelText('Search').focus()
        await wait(10_000)
        expect(box()).toBeNull()
        screen.getByLabelText('Search').blur()
        act(() => void toast.info('Saved'))
        await wait(4000)
        expect(box()).toBeNull()
        await wait(4000)
        expect(box()).not.toBeNull()
        view.unmount()
    })

    it('once for a page load, also when the frame of the page is built again', async () => {
        const view = await open()
        await press('Not now')
        view.unmount()
        later(8)
        render(<Page id="ana" club={BARCA} />)
        await wait(10_000)
        expect(box()).toBeNull()
    })
})

describe('the site was in the background', () => {
    const MINUTE = 60_000
    const show = (state) =>
        act(async () => {
            Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
            document.dispatchEvent(new Event('visibilitychange'))
        })
    const away = async (minutes) => {
        await show('hidden')
        vi.setSystemTime(Date.now() + minutes * MINUTE)
        await show('visible')
    }
    const after = async (props) => {
        const view = await open('ana', { ms: 600, ...props })
        view.change({ notice: null, extra: null })
        await wait(5000)
        expect(box()).toBeNull()
        return view
    }

    it('for half an hour: a new visit, also if a notice was there before', async () => {
        await after({ notice: { id: 3 } })
        await away(29)
        await wait(10_000)
        expect(box()).toBeNull()
        await away(30)
        await wait(2400)
        expect(box()).toBeNull()
        await wait(700)
        expect(box()).not.toBeNull()
    })

    it('two short times don’t add up', async () => {
        await after({ notice: { id: 3 } })
        await away(20)
        await away(20)
        await wait(10_000)
        expect(box()).toBeNull()
    })

    it('a page that was opened in the background counts from there', async () => {
        await show('hidden')
        const view = await open('ana', { ms: 600, notice: { id: 3 } })
        view.change({ notice: null })
        vi.setSystemTime(Date.now() + 31 * MINUTE)
        await show('visible')
        await wait(3500)
        expect(box()).not.toBeNull()
    })

    it('a page that is never loaded again: 7 days apart, twice at most', async () => {
        await open()
        await press('Not now')
        await away(6.9 * 24 * 60)
        await wait(10_000)
        expect(box()).toBeNull()
        await away(0.2 * 24 * 60)
        await wait(4000)
        await press('Not now')
        await away(100 * 24 * 60)
        await wait(10_000)
        expect(box()).toBeNull()
    })

    it('not a second one on top of one that is open', async () => {
        await open()
        await away(8 * 24 * 60)
        await wait(10_000)
        expect(screen.getAllByRole('dialog')).toHaveLength(1)
        expect(JSON.parse(browser.data['fi-push-ask:ana']).times).toBe(1)
    })

    it('never after turning it off by hand, nor if another tab has turned it on', async () => {
        await after({ notice: { id: 3 } })
        browser.data['fi-push'] = JSON.stringify({ user: 'ana', id: 9, endpoint: 'https://fcm.googleapis.com/fcm/send/tab' })
        await away(60)
        await wait(10_000)
        expect(box()).toBeNull()
        await act(() => push.turnOff())
        await away(60)
        await wait(10_000)
        expect(box()).toBeNull()
    })

    it('it asks the server again: the question can have been switched off meanwhile', async () => {
        await after({ notice: { id: 3 } })
        await act(() => push.load())
        server.ask = false
        await away(60)
        await wait(10_000)
        expect(box()).toBeNull()
    })
})

describe('how often', () => {
    const ANSWERS = [
        ['"Not now"', () => press('Not now')],
        ['Escape', () => act(async () => box().close())], // the browser closes it
        ['closing the page', async () => {}],
    ]
    it.each(ANSWERS)('%s: once more after 7 days, then never', async (_, answer) => {
        await open()
        await answer()
        later(6.9)
        await open()
        expect(box()).toBeNull()
        later(0.2)
        await open()
        expect(box()).not.toBeNull()
        await answer()
        later(400)
        await open()
        expect(box()).toBeNull()
    })

    it('for each person on their own', async () => {
        await open('ana')
        await press('Not now')
        await open('ben')
        expect(box()).not.toBeNull()
    })

    it.each([
        ['turned off by hand', async () => act(() => push.turnOff())],
        ['removed from the list here', async () => act(() => push.remove(push.id))],
        ['removed from the list on another device', async () => void (server.devices = [])],
    ])('%s: never again', async (_, off) => {
        await open()
        await press('Turn on notifications')
        await off()
        await open()
        expect(push.id).toBeNull()
        later(400)
        await open()
        expect(box()).toBeNull()
    })

    it('its address had gone, found by "Send a test": that isn’t by hand', async () => {
        await open()
        await press('Turn on notifications')
        await act(() => push.turnOff(false))
        later(8)
        await open()
        expect(box()).not.toBeNull()
    })
})

describe('with the small question after "Notify me"', () => {
    const small = () => screen.queryByText(/^Get this on /)

    it.each(['Not now', 'Turn on notifications'])('after "%s" in the box, not for 7 days', async (answer) => {
        browser.answer = 'default' // no answer to the browser's question: still off
        await open()
        await press(answer)
        await act(() => push.offer())
        expect(small()).toBeNull()
        later(6.9)
        await act(() => push.offer())
        expect(small()).toBeNull()
        later(0.2)
        await act(() => push.offer())
        expect(small()).not.toBeNull()
    })

    it('after the small one the box doesn’t come for 7 days, and then the small one still waits for its 30', async () => {
        await open('ana', { ms: 600 })
        await act(() => push.offer())
        await press('Not now')
        await wait(10_000)
        expect(box()).toBeNull()
        later(6.9)
        await open()
        expect(box()).toBeNull()
        later(0.2)
        await open()
        expect(box()).not.toBeNull()
        await press('Not now')
        later(8)
        await act(() => push.offer())
        expect(small()).toBeNull()
        later(16)
        await act(() => push.offer())
        expect(small()).not.toBeNull()
    })
})

describe('signing in again on this device', () => {
    const turnedOn = async (id = 'ana') => {
        await open(id)
        await press('Turn on notifications')
        expect(push.active).toBe(true)
    }
    const signOut = (id = 'ana', everywhere = false) => act(() => forgetDevice(id, everywhere))

    it('the same account: on again by itself, without the box', async () => {
        await turnedOn()
        await signOut()
        expect([browser.subscription, server.devices]).toEqual([null, []])
        await open()
        expect(push.active).toBe(true)
        expect(server.devices).toHaveLength(1)
        expect(box()).toBeNull()
        expect(window.Notification.requestPermission).toHaveBeenCalledTimes(1) // nobody is asked again
        await signOut()
        await open()
        expect(push.active).toBe(true) // and every time
    })

    it('a different account: never, they see the box; the first one still has it on after that', async () => {
        await turnedOn()
        await signOut()
        await open('ben')
        expect(push.active).toBe(false)
        expect(box()).not.toBeNull()
        await press('Not now')
        await signOut('ben')
        await open('ana')
        expect(push.active).toBe(true)
        await signOut('ana')
        await open('ben')
        expect(push.active).toBe(false)
    })

    it('not after "sign out everywhere"', async () => {
        await turnedOn()
        await signOut('ana', true)
        await open()
        expect(push.active).toBe(false)
    })

    it('nor if turning it on again hadn’t worked before "sign out everywhere"', async () => {
        await turnedOn()
        await signOut()
        api.addDevice.mockRejectedValueOnce(new Error('away'))
        later(8)
        await open()
        expect(push.active).toBe(false)
        expect(box()).toBeNull() // it tries again at the next visit
        await signOut('ana', true)
        await open()
        expect(push.active).toBe(false)
    })

    it('not if it was turned off by hand, or removed from the list on another device just before', async () => {
        await turnedOn()
        await act(() => push.turnOff())
        await signOut()
        await open()
        expect(push.active).toBe(false)
        setUp()
        await turnedOn('cleo')
        server.devices = []
        await signOut('cleo')
        await open('cleo')
        expect(push.active).toBe(false)
    })

    it('not without the browser’s permission: then it isn’t tried again either', async () => {
        await turnedOn()
        await signOut()
        browser.permission = 'default'
        await open()
        expect(push.active).toBe(false)
        browser.permission = 'granted'
        await open()
        expect(push.active).toBe(false)
    })

    it('also if the server wasn’t there when they signed out', async () => {
        await turnedOn()
        api.turnDeviceOff.mockRejectedValueOnce(new Error('away'))
        await signOut()
        await open()
        expect(push.active).toBe(true)
    })

    it('someone signs out while it is still being turned on: it isn’t for whoever comes next', async () => {
        await turnedOn()
        await signOut()
        let ready
        browser.pushManager.subscribe.mockImplementationOnce(({ applicationServerKey }) => new Promise((resolve) => (ready = () => resolve(browser.subscribeNow(applicationServerKey)))))
        api.addDevice.mockClear()
        await open()
        await signOut()
        await act(async () => ready())
        expect(api.addDevice).not.toHaveBeenCalled()
        expect(browser.subscription).toBeNull()
        await open()
        expect(push.active).toBe(true) // and Ana still has it on
    })

    it('the same just after "Turn on notifications": no word about it to whoever comes next, whose own goes through', async () => {
        const ready = slowBrowser()
        await open()
        await press('Turn on notifications')
        await signOut()
        browser.pushManager.subscribe.mockImplementation(async ({ applicationServerKey }) => browser.subscribeNow(applicationServerKey))
        await open('ben', { ms: 4000 })
        await press('Turn on notifications')
        expect(push.active).toBe(true)
        const bens = browser.subscription
        browser.subscribeNow = () => bens // the browser has only one
        await act(async () => ready())
        expect([push.active, browser.subscription === bens, server.devices.length]).toEqual([true, true, 1])
        expect(JSON.parse(browser.data['fi-push']).user).toBe('ben')
        expect(screen.queryByText(/Couldn’t turn/)).toBeNull()
    })
})
