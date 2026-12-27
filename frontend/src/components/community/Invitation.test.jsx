// @vitest-environment jsdom
import React from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NotificationsProvider } from '../../context/NotificationsContext'
import { answerInvitation, fetchInvitation } from '../../services/communityApi'
import { fetchNotifications, markNotificationsRead, updateNotificationPrefs } from '../../services/notificationsApi'
import { resetToastKeys } from '../../utils/toastKeys'
import { closeTour, openTour } from '../../utils/tourGate'
import NotificationBell from '../notifications/NotificationBell'
import { ToastProvider } from '../ToastContext'
import { setUnread, useUnread } from '../../utils/unread'
import CommunityPrompts from './CommunityPrompts'

// The real provider, bell, toasts and box together.
vi.mock('../../services/communityApi', () => ({ fetchInvitation: vi.fn(), answerInvitation: vi.fn() }))
vi.mock('../../services/notificationsApi', () => ({
    fetchNotifications: vi.fn(),
    markNotificationsRead: vi.fn(async () => ({ unread: 0 })),
    deleteNotification: vi.fn(),
    fetchNotificationPrefs: vi.fn(async () => ({ prefs: {} })),
    updateNotificationPrefs: vi.fn(),
}))
const auth = vi.hoisted(() => ({ user: null }))
vi.mock('../../context/useAuth', async (importOriginal) => ({ ...(await importOriginal()), useAuth: () => auth }))

const BARCA = { id: 81, name: 'FC Barcelona', short_name: 'Barça', logo_url: 'https://crests.test/81.png', club_colors: 'Red / Blue' }
const ROOMS = [{ id: 3, name: 'Bayern' }, { id: 4, name: 'Sevilla FC' }, { id: 6, name: 'Inter' }]
const TITLE = 'Join the Barça community?'
const invitation = (leave = []) => ({ invitation: { club: BARCA, leave }, hello: null })
const hello = { invitation: null, hello: { room_id: 2, name: 'Barça', others: 4 } }
const notification = (data = {}, extra = {}) => ({ id: 7, kind: 'community_invite', title: TITLE, body: 'Chat with other Barça fans.', link: '/community', image: null, data: { club_id: 81, ...data }, created_at: '2026-12-27T10:00:00Z', read_at: null, ...extra })
let people = 0, list, view

const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const Where = () => <p data-testid="where">{useLocation().pathname}</p>
const Unread = () => <output>{useUnread().unread}</output>
const tree = (key = 'page', path = '/fixtures') => (
    <MemoryRouter key={key} initialEntries={[path]}>
        <ToastProvider>
            <NotificationsProvider community>
                <CommunityPrompts />
                <Unread />
                <NotificationBell />
                <input aria-label="Search" />
                <Routes>
                    <Route path="*" element={<Where />} />
                </Routes>
            </NotificationsProvider>
        </ToastProvider>
    </MemoryRouter>
)
const open = async () => {
    view = render(tree())
    await wait(1)
}
const box = () => screen.queryByRole('dialog', { name: TITLE })
const press = async (name) => {
    await act(async () => fireEvent.click(screen.getByRole('button', { name })))
    await wait(1)
}
const toasts = () => [...document.querySelectorAll('[data-toast] .font-bold')].map((el) => el.textContent)

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-27T12:00:00Z') })
    resetToastKeys()
    // jsdom has no modal dialogs.
    window.HTMLDialogElement.prototype.showModal = function () {
        this.open = true
    }
    window.HTMLDialogElement.prototype.close = function () {
        this.open = false
        this.dispatchEvent(new Event('close'))
    }
    Object.defineProperty(window, 'localStorage', { value: { getItem: () => null, setItem() {} }, configurable: true })
    auth.user = { id: `person-${(people += 1)}`, favoriteClub: { id: 81 } } // someone else: a new page load
    list = []
    fetchNotifications.mockReset().mockImplementation(async () => ({ notifications: list, unread: list.filter((n) => !n.read_at).length }))
    fetchInvitation.mockReset().mockResolvedValue(invitation())
    answerInvitation.mockReset().mockImplementation(async (_, answer) => {
        list = list.map((n) => ({ ...n, read_at: 'now', data: { ...n.data, answer }, link: answer === 'join' ? '/community/2' : '/community' }))
        return { room: answer === 'join' ? { id: 2 } : null }
    })
    markNotificationsRead.mockClear()
    updateNotificationPrefs.mockReset()
})
afterEach(() => {
    closeTour()
    vi.useRealTimers()
})

describe('the question', () => {
    it('comes once per page load, with one request, and not again when the shell is built again', async () => {
        await open()
        expect(box()).toBeNull()
        await wait(1000)
        expect(within(box()).getByText('You picked Barça')).toBeTruthy()
        expect(fetchInvitation.mock.calls).toEqual([[81, false]])
        await press('Not now')
        view.rerender(tree('another page'))
        await wait(130_000)
        expect(box()).toBeNull()
        expect(fetchInvitation).toHaveBeenCalledTimes(1)
    })

    it('starts with the focus on its title', async () => {
        await open()
        await wait(1000)
        expect(document.activeElement.textContent).toBe(TITLE)
    })

    it('"Not now" closes it at once; Escape too', async () => {
        await open()
        await wait(1000)
        act(() => void box().dispatchEvent(new Event('cancel', { cancelable: true })))
        expect(box()).toBeNull()
        expect(answerInvitation.mock.calls).toEqual([[81, 'not_now']])
    })

    it('"Join" joins, says so and leads to the room', async () => {
        await open()
        await wait(1000)
        await press('Join Barça community')
        expect(answerInvitation.mock.calls).toEqual([[81, 'join', undefined]])
        expect(box()).toBeNull()
        expect(toasts()).toEqual(['You’re in the Barça room'])
        await press(/^You’re in the Barça room/)
        expect(screen.getByTestId('where').textContent).toBe('/community/2')
    })

    it.each([
        ['someone is typing', () => screen.getByLabelText('Search').focus(), () => document.activeElement.blur()],
        ['a tour is open', openTour, closeTour],
        ['another box is open', () => document.body.insertAdjacentHTML('beforeend', '<div role="dialog" id="other"></div>'), () => document.getElementById('other').remove()],
        ['the page is loading', () => document.body.insertAdjacentHTML('beforeend', '<div data-loading id="other"></div>'), () => document.getElementById('other').remove()],
        ['the tab is hidden', () => Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }), () => delete document.visibilityState],
    ])('waits while %s', async (_, start, end) => {
        await open()
        act(start)
        await wait(5000)
        expect(box()).toBeNull()
        act(end)
        await wait(1000)
        expect(box()).toBeTruthy()
    })

    it('comes right after picking another club, and says that it was picked', async () => {
        fetchInvitation.mockResolvedValueOnce({ invitation: null, hello: null })
        await open()
        auth.user = { ...auth.user, favoriteClub: { id: 5 } }
        view.rerender(tree())
        await wait(1000)
        expect(fetchInvitation.mock.calls).toEqual([[81, false], [5, true]])
        expect(box()).toBeTruthy()
    })

    it('an answer for the club before the change is not shown', async () => {
        let late
        fetchInvitation.mockReturnValueOnce(new Promise((resolve) => (late = resolve))).mockResolvedValueOnce({ invitation: null, hello: null })
        await open()
        auth.user = { ...auth.user, favoriteClub: { id: 5 } }
        view.rerender(tree())
        late(invitation())
        await wait(3000)
        expect(box()).toBeNull()
    })

    it('a failed request shows nothing', async () => {
        fetchInvitation.mockRejectedValue(new Error('offline'))
        await open()
        await wait(5000)
        expect(box()).toBeNull()
        expect(fetchInvitation).toHaveBeenCalledTimes(1)
    })
})

describe('in 3 rooms already', () => {
    it('offers to choose one to leave, and can’t join before that', async () => {
        fetchInvitation.mockResolvedValue(invitation(ROOMS))
        await open()
        await wait(1000)
        expect(within(box()).getByRole('group', { name: /^You’re in 3 club rooms already/ })).toBeTruthy()
        expect(screen.getByRole('button', { name: 'Join Barça community' }).disabled).toBe(true)
        fireEvent.click(screen.getByRole('radio', { name: 'Leave Sevilla FC' }))
        await press('Leave Sevilla FC and join Barça')
        expect(answerInvitation.mock.calls).toEqual([[81, 'join', 4]])
    })

    it('since the question came: says why joining failed, and then offers to choose', async () => {
        await open()
        await wait(1000)
        answerInvitation.mockRejectedValueOnce(Object.assign(new Error(), { status: 409, body: { detail: 'You can be in 3 club rooms. Leave one to join this one.' } }))
        fetchInvitation.mockResolvedValue(invitation(ROOMS))
        await press('Join Barça community')
        expect(within(box()).getByRole('alert').textContent).toBe('You can be in 3 club rooms. Leave one to join this one.')
        expect(screen.getAllByRole('radio')).toHaveLength(3)
    })
})

describe('the notification', () => {
    const fromBell = async () => {
        await press(/^Notifications/)
        await press(/^Join the Barça community/)
    }

    it('opens the same invitation, asked for again', async () => {
        fetchInvitation.mockResolvedValueOnce({ invitation: null, hello: null })
        list = [notification()]
        await open()
        await fromBell()
        expect(fetchInvitation.mock.calls[1].slice(0, 2)).toEqual([81, false])
        expect(markNotificationsRead).toHaveBeenCalledWith([7])
        await press('Join Barça community')
        expect(answerInvitation).toHaveBeenCalledTimes(1)
    })

    it('once answered, leads to the room instead', async () => {
        fetchInvitation.mockResolvedValue({ invitation: null, hello: null })
        list = [notification({ answer: 'join' }, { link: '/community/2', read_at: 'now' })]
        await open()
        await fromBell()
        expect(box()).toBeNull()
        expect(screen.getByTestId('where').textContent).toBe('/community/2')
    })

    it('for a room that is closed meanwhile: says so, and closing it answers nothing', async () => {
        fetchInvitation.mockResolvedValue({ invitation: null, hello: null })
        list = [notification()]
        await open()
        await fromBell()
        expect(within(box()).getByText(/isn’t open any more/)).toBeTruthy()
        expect(screen.queryByRole('button', { name: /^Join/ })).toBeNull()
        await press('Close')
        expect(box()).toBeNull()
        expect(answerInvitation).not.toHaveBeenCalled()
    })

    it('an answer on another device closes the question here with the next check', async () => {
        const other = notification({ club_id: 5, answer: 'join' }, { id: 6, read_at: 'now' }) // another club's
        list = [notification({}, { read_at: 'now' }), other]
        await open()
        await wait(1000)
        expect(box()).toBeTruthy()
        list = [notification({ answer: 'not_now' }, { read_at: 'now' }), other]
        await wait(60_000)
        expect(box()).toBeNull()
        expect(answerInvitation).not.toHaveBeenCalled()
    })

    it.each(['Not now', 'Join Barça community'])('an answer in another tab closes it at once, and "%s" here is told to the others', async (answer) => {
        const sent = []
        const tabs = []
        vi.stubGlobal('BroadcastChannel', class {
            constructor() { tabs.push(this) }
            postMessage(m) { sent.push(m) }
            close() {}
        })
        list = [notification({}, { read_at: 'now' })]
        await open()
        await wait(1000)
        list = [notification({ answer: 'join' }, { read_at: 'now' })]
        await act(async () => tabs[0].onmessage())
        expect(box()).toBeNull()
        expect(sent).toEqual([])
        fetchInvitation.mockResolvedValue(invitation())
        list = [notification({}, { read_at: 'now' })]
        auth.user = { id: `person-${(people += 1)}`, favoriteClub: { id: 81 } }
        view.rerender(tree('second'))
        await wait(1001)
        await press(answer)
        expect(sent).toEqual(['answered'])
        vi.unstubAllGlobals()
    })
})

describe('"say hello"', () => {
    beforeEach(() => fetchInvitation.mockResolvedValue(hello))

    it('shows a number, and "Say hello" opens the room', async () => {
        await open()
        await wait(1000)
        expect(toasts()).toEqual(['4 others are online in Barça'])
        const names = within(document.querySelector('[data-toast]')).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)
        expect(names).toEqual(['Say hello', 'Don’t show again', 'Dismiss notification'])
        await press('Say hello')
        expect(screen.getByTestId('where').textContent).toBe('/community/2')
        expect(toasts()).toEqual([])
        expect(updateNotificationPrefs).not.toHaveBeenCalled()
    })

    it('"Don’t show again" turns it off, and says where to turn it on', async () => {
        updateNotificationPrefs.mockResolvedValue({ prefs: { community_hello: false } })
        await open()
        await wait(1000)
        await press('Don’t show again')
        expect(updateNotificationPrefs.mock.calls).toEqual([[{ community_hello: false }]])
        expect(toasts()).toEqual(['You won’t see this again'])
        expect(screen.getByTestId('where').textContent).toBe('/fixtures')
    })

    it('says so if that isn’t saved', async () => {
        updateNotificationPrefs.mockRejectedValue(new Error('offline'))
        await open()
        await wait(1000)
        await press('Don’t show again')
        expect(toasts()).toEqual(['Couldn’t save'])
    })

    it('waits while someone types, and is dropped once the number is old', async () => {
        await open()
        act(() => screen.getByLabelText('Search').focus())
        await wait(121_000)
        act(() => document.activeElement.blur())
        await wait(2000)
        expect(toasts()).toEqual([])
    })

    it('stays away in Community itself', async () => {
        view = render(tree('page', '/community/2'))
        await wait(2000)
        expect(toasts()).toEqual([])
    })

    it('stays away with pop-up notifications turned off', async () => {
        window.localStorage.getItem = (k) => (k === 'fi-toast-notifications' ? 'off' : null)
        await open()
        await wait(2000)
        expect(toasts()).toEqual([])
    })
})

describe('the number of unread messages', () => {
    const number = () => document.querySelector('output').textContent

    it('comes with the one request of the page', async () => {
        fetchInvitation.mockResolvedValue({ invitation: null, hello: null, unread: 3 })
        await open()
        expect([number(), fetchInvitation.mock.calls.length]).toEqual(['3', 1])
    })

    it('is nothing for someone else who signs in, until the server answers', async () => {
        fetchInvitation.mockResolvedValue({ invitation: null, hello: null, unread: 3 })
        await open()
        fetchInvitation.mockImplementation(() => new Promise(() => {}))
        auth.user = { id: 'someone-else', favoriteClub: null }
        view.rerender(tree())
        await wait(1)
        expect(number()).toBe('0')
    })

    it('on the Community page the list of rooms decides', async () => {
        window.history.replaceState(null, '', '/community/2')
        fetchInvitation.mockImplementation(async () => {
            setUnread({ unread: 1 })
            return { invitation: null, hello: null, unread: 3 }
        })
        await open()
        window.history.replaceState(null, '', '/')
        expect(number()).toBe('1')
    })
})
