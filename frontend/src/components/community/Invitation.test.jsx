// @vitest-environment jsdom
import React from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NotificationsProvider } from '../../context/NotificationsContext'
import { answerInvitation, answerMatchInvitation, fetchInvitation, fetchUnread } from '../../services/communityApi'
import { fetchNotifications, markNotificationsRead, updateNotificationPrefs } from '../../services/notificationsApi'
import { resetToastKeys } from '../../utils/toastKeys'
import { closeTour, openTour } from '../../utils/tourGate'
import NotificationBell from '../notifications/NotificationBell'
import { ToastProvider } from '../ToastContext'
import { setUnread, useUnread } from '../../utils/unread'
import CommunityPrompts from './CommunityPrompts'

// The real provider, bell, toasts and box together.
vi.mock('../../services/communityApi', () => ({ fetchInvitation: vi.fn(), fetchUnread: vi.fn(), answerInvitation: vi.fn(), answerMatchInvitation: vi.fn() }))
vi.mock('../../services/notificationsApi', () => ({
    fetchNotifications: vi.fn(),
    markNotificationsRead: vi.fn(async () => ({ unread: 0 })),
    deleteNotification: vi.fn(),
    fetchNotificationPrefs: vi.fn(async () => ({ prefs: {} })),
    updateNotificationPrefs: vi.fn(),
}))
const chime = vi.hoisted(() => vi.fn())
vi.mock('../../utils/toastSound', async (importOriginal) => ({ ...(await importOriginal()), playToastSound: chime }))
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
const Where = () => {
    const { pathname, state } = useLocation()
    return <p data-testid="where" data-state={JSON.stringify(state)}>{pathname}</p>
}
const Unread = () => <output>{useUnread().unread}</output>
const tree = (key = 'page', path = '/fixtures') => (
    <MemoryRouter key={key} initialEntries={[path]}>
        <ToastProvider>
            <NotificationsProvider community>
                <CommunityPrompts />
                <Unread />
                <NotificationBell />
                <input aria-label="Search" />
                <Link to="/fixtures">Fixtures</Link>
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
    fetchUnread.mockReset().mockResolvedValue({ unread: 2, unread_room: null, talking: [] })
    chime.mockClear()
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
        expect(fetchInvitation.mock.calls).toEqual([[81, false, true]])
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
        expect(fetchInvitation.mock.calls).toEqual([[81, false, true], [5, true, true]])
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

const GENERAL = { room_id: 1, name: 'General' }
const ROOM = { room_id: 2, name: 'Barça' }
const talking = (...rooms) => ({ invitation: null, talking: rooms, hello: null, unread: 1, unread_room: null })
const MINUTE = 60_000
const tab = async (state) => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
    await act(async () => fireEvent(document, new Event('visibilitychange')))
    await wait(1)
}
const place = () => [screen.getByTestId('where').textContent, JSON.parse(screen.getByTestId('where').dataset.state)]
const title = (text) => screen.getByRole('button', { name: text })

describe('"people are talking"', () => {
    afterEach(() => vi.restoreAllMocks())

    it.each([
        ['one room', [ROOM], 'People are talking in Barça', ['/community/2', { opened: true, unread: true }]],
        ['two', [GENERAL, ROOM], 'People are talking in General and Barça', ['/community', { pick: true }]],
        ['three', [GENERAL, ROOM, ROOMS[0]], 'People are talking in General, Barça and 1 more', ['/community', { pick: true }]],
        ['four', [GENERAL, ROOM, ...ROOMS.slice(0, 2)], 'People are talking in General, Barça and 2 more', ['/community', { pick: true }]],
    ])('%s: what it says, its sound, and where it leads', async (_, rooms, text, to) => {
        fetchInvitation.mockResolvedValue(talking(...rooms))
        await open()
        await wait(1000)
        expect(toasts()).toEqual([text])
        expect(chime.mock.calls).toEqual([['message']])
        expect(document.querySelector('[data-toast]').dataset.toast).toBe('timed')
        await act(async () => fireEvent.click(title(text)))
        expect(place()).toEqual(to)
        expect(toasts()).toEqual([])
        await wait(MINUTE)
        expect(toasts()).toEqual([])
    })

    it('is asked for with the page, then every 15 minutes, in the same request as the number', async () => {
        fetchInvitation.mockResolvedValue(talking())
        await open()
        expect(fetchInvitation.mock.calls).toEqual([[81, false, true]])
        fetchUnread.mockResolvedValue({ unread: 4, unread_room: 2, talking: [ROOM] })
        await wait(15 * MINUTE - 2000)
        expect(fetchUnread).not.toHaveBeenCalled()
        await wait(4000)
        expect(fetchUnread.mock.calls).toEqual([[true]])
        expect([toasts(), document.querySelector('output').textContent]).toEqual([['People are talking in Barça'], '4'])
        await wait(15 * MINUTE - 5000)
        expect(fetchUnread).toHaveBeenCalledTimes(1)
        await wait(5000)
        expect(fetchUnread).toHaveBeenCalledTimes(2)
    })

    it('not while the tab is hidden: then once, when it is visible again', async () => {
        fetchInvitation.mockResolvedValue(talking())
        await open()
        await tab('hidden')
        await wait(40 * MINUTE)
        expect(fetchUnread).not.toHaveBeenCalled()
        await tab('visible')
        await wait(3000)
        expect(fetchUnread.mock.calls).toEqual([[true]])
    })

    it('a failed request is tried again after 15 minutes, not at once', async () => {
        fetchInvitation.mockResolvedValue(talking())
        fetchUnread.mockRejectedValue(new Error('offline'))
        await open()
        await wait(29 * MINUTE)
        expect(fetchUnread).toHaveBeenCalledTimes(1)
        expect(document.querySelector('output').textContent).toBe('1')
    })

    it('goes before "say hello", which isn’t shown after it either', async () => {
        fetchInvitation.mockResolvedValue({ ...talking(ROOM), hello: hello.hello })
        await open()
        await wait(20_000)
        expect(toasts()).toEqual([])
        expect(chime).toHaveBeenCalledTimes(1)
    })

    it('waits while someone types', async () => {
        fetchInvitation.mockResolvedValue(talking(ROOM))
        await open()
        act(() => screen.getByLabelText('Search').focus())
        await wait(5000)
        expect([toasts(), chime.mock.calls.length]).toEqual([[], 0])
        act(() => document.activeElement.blur())
        await wait(1000)
        expect(toasts()).toEqual(['People are talking in Barça'])
    })

    it('waits for the tour, and for the invitation to be answered', async () => {
        fetchInvitation.mockResolvedValue({ ...talking(ROOM), ...invitation(), talking: [ROOM] })
        await open()
        openTour()
        await wait(3000)
        expect([box(), toasts()]).toEqual([null, []])
        closeTour()
        await wait(1000)
        expect([Boolean(box()), toasts()]).toEqual([true, []])
        await wait(5000)
        expect(toasts()).toEqual([])
        await press('Not now')
        await wait(1000)
        expect(toasts()).toEqual(['People are talking in Barça'])
    })

    it('not in Community, nor for 15 minutes after it', async () => {
        window.history.replaceState(null, '', '/community/2')
        fetchInvitation.mockResolvedValue(talking(ROOM))
        view = render(tree('page', '/community/2'))
        await wait(1)
        expect(fetchInvitation.mock.calls).toEqual([[81, false, false]])
        await wait(40 * MINUTE)
        expect([toasts(), fetchUnread.mock.calls.length]).toEqual([[], 0])
        window.history.replaceState(null, '', '/')
        await act(async () => fireEvent.click(screen.getByRole('link', { name: 'Fixtures' })))
        await wait(15 * MINUTE - 2000)
        expect(fetchUnread).not.toHaveBeenCalled()
        await wait(3000)
        expect(fetchUnread.mock.calls).toEqual([[true]])
    })

    it('with pop-up notifications turned off only the number is asked for', async () => {
        window.localStorage.getItem = (k) => (k === 'fi-toast-notifications' ? 'off' : null)
        fetchInvitation.mockResolvedValue(talking())
        await open()
        await wait(15 * MINUTE)
        expect([fetchInvitation.mock.calls, fetchUnread.mock.calls]).toEqual([[[81, false, false]], [[false]]])
    })

    it('an older backend says nothing about it', async () => {
        fetchInvitation.mockResolvedValue({ invitation: null, hello: null, unread: 3 })
        fetchUnread.mockResolvedValue({ unread: 5 })
        await open()
        await wait(16 * MINUTE)
        expect([toasts(), document.querySelector('output').textContent]).toEqual([[], '5'])
    })
})

describe('someone returns to the tab', () => {
    const number = () => document.querySelector('output').textContent
    afterEach(() => vi.restoreAllMocks())

    it('the number is asked for again, at most once a minute', async () => {
        fetchInvitation.mockResolvedValue(talking())
        await open()
        await tab('hidden')
        await tab('visible')
        expect(fetchUnread).not.toHaveBeenCalled() // it came with the page just now
        await wait(MINUTE)
        await tab('hidden')
        expect(fetchUnread).not.toHaveBeenCalled()
        await tab('visible')
        expect([fetchUnread.mock.calls, number()]).toEqual([[[false]], '2'])
        await tab('visible')
        expect(fetchUnread).toHaveBeenCalledTimes(1)
        await wait(MINUTE)
        fetchUnread.mockRejectedValue(new Error('offline'))
        await tab('visible')
        await tab('visible') // a failed one counts too
        expect([fetchUnread.mock.calls.length, number()]).toEqual([2, '2'])
    })

    it('not in Community: the list of rooms has it', async () => {
        window.history.replaceState(null, '', '/community')
        view = render(tree('page', '/community'))
        await wait(5 * MINUTE)
        await tab('visible')
        expect(fetchUnread).not.toHaveBeenCalled()
        window.history.replaceState(null, '', '/')
    })
})

describe('the invitation to a match room', () => {
    const club = (id, name, club_colors) => ({ id, name, short_name: name, logo_url: `https://crests.test/${id}.png`, club_colors })
    const data = { room_id: 50, kickoff: '2026-12-27T20:00:00Z', home: club(81, 'Barça', 'Red / Blue'), away: club(86, 'Real Madrid', 'White / Purple') }
    const NAME = 'Barça vs Real Madrid'
    const match = (extra) => ({ invitation: null, match_invitation: { ...data, name: NAME }, talking: [], hello: null, ...extra })
    const row = (answer, extra) => ({ id: 9, kind: 'community_match_invite', title: NAME, body: 'Join the chat?', link: '/community/50', image: null, data: { ...data, ...(answer && { answer }) }, created_at: '2026-12-27T10:00:00Z', read_at: 'now', ...extra })
    const matchBox = () => screen.queryByRole('dialog', { name: NAME })

    beforeEach(() => {
        list = [row()]
        fetchInvitation.mockResolvedValue(match())
        answerInvitation.mockResolvedValue({ room: null }) // it leaves the match's notification alone
        answerMatchInvitation.mockReset().mockImplementation(async (_, answer) => {
            list = [row(answer)]
        })
    })

    it('comes by itself, with both clubs and the kick-off', async () => {
        await open()
        await wait(1000)
        const inside = within(matchBox())
        expect(inside.getByText('Join the chat?')).toBeTruthy()
        expect(inside.getByText(/^Kick-off: (Today|Tomorrow|Mon)/)).toBeTruthy()
        expect([...matchBox().querySelectorAll('img')].map((i) => i.src)).toEqual(['https://crests.test/81.png', 'https://crests.test/86.png'])
        expect(inside.getAllByRole('button').map((b) => b.textContent)).toEqual(['Not now', 'Join'])
        expect(document.activeElement.textContent).toBe(NAME)
    })

    it('says so once the match is on', async () => {
        fetchInvitation.mockResolvedValue(match({ match_invitation: { ...data, kickoff: '2026-12-27T11:30:00Z', name: NAME } }))
        await open()
        await wait(1000)
        expect(within(matchBox()).getByText('Match room · live now')).toBeTruthy()
        expect(within(matchBox()).queryByText(/Kick-off/)).toBeNull()
    })

    it('"Join" opens the room', async () => {
        await open()
        await wait(1000)
        await press('Join')
        expect(answerMatchInvitation.mock.calls).toEqual([[50, 'join']])
        expect([matchBox(), screen.getByTestId('where').textContent, screen.getByTestId('where').dataset.state]).toEqual([null, '/community/50', '{"opened":true}'])
    })

    it('"Not now" and Escape close it for good', async () => {
        await open()
        await wait(1000)
        await press('Not now')
        expect(matchBox()).toBeNull()
        expect(answerMatchInvitation.mock.calls).toEqual([[50, 'not_now']])
        await act(async () => screen.getByRole('button', { name: /^Notifications/ }).click())
        await act(async () => screen.getByText(NAME).click())
        expect([matchBox(), screen.getByTestId('where').textContent]).toEqual([null, '/community/50']) // answered: it only leads there
        fetchInvitation.mockResolvedValue(match())
        auth.user = { ...auth.user, id: 'someone-else' }
        list = [row()]
        view.rerender(tree('next page load'))
        await wait(1001)
        act(() => void matchBox().dispatchEvent(new Event('cancel', { cancelable: true })))
        expect(answerMatchInvitation.mock.calls.at(-1)).toEqual([50, 'not_now'])
    })

    it('says why joining failed, and stays', async () => {
        answerMatchInvitation.mockRejectedValue(Object.assign(new Error('x'), { status: 409, body: { detail: 'This room is closed.' } }))
        await open()
        await wait(1000)
        await press('Join')
        expect(within(matchBox()).getByRole('alert').textContent).toContain('This room is closed.')
        expect(screen.getByTestId('where').textContent).toBe('/fixtures')
    })

    it('one at a time: the club’s first, then this, then "people are talking", never "say hello" on top', async () => {
        const seconds = async (n) => { // one by one: within one act() nothing is drawn
            for (let i = 0; i < n; i++) await wait(1000)
        }
        fetchInvitation.mockResolvedValue(match({ ...invitation(), hello: { room_id: 2, name: 'Barça', others: 4 }, talking: [{ room_id: 1, name: 'General' }] }))
        await open()
        await seconds(3)
        expect([Boolean(box()), Boolean(matchBox()), toasts()]).toEqual([true, false, []])
        await press('Not now')
        await wait(1000)
        expect([Boolean(box()), Boolean(matchBox()), toasts()]).toEqual([false, true, []])
        await seconds(3)
        expect(toasts()).toEqual([])
        await press('Not now')
        await wait(1000)
        expect(toasts()).toEqual(['People are talking in General'])
        await seconds(3)
        expect(toasts()).toEqual(['People are talking in General'])
    })

    it('someone who is online when the room is made: a toast, which opens the box', async () => {
        list = []
        fetchInvitation.mockResolvedValue(match({ match_invitation: null }))
        await open()
        list = [row(null, { read_at: null })]
        await wait(60_000)
        expect(toasts()).toEqual([NAME])
        await press(new RegExp(`^${NAME}`))
        expect(matchBox()).toBeTruthy()
    })

    it.each([['ends or is deleted', () => []], ['is answered on another device', () => [row('not_now')]]])('closes by itself when it %s', async (_, after) => {
        await open()
        await wait(1000)
        expect(matchBox()).toBeTruthy()
        list = after()
        await wait(60_000)
        expect(matchBox()).toBeNull()
        expect(answerMatchInvitation).not.toHaveBeenCalled()
    })

    it('isn’t asked on top of that room itself', async () => {
        window.history.replaceState(null, '', '/community/50')
        await open()
        await wait(3000)
        window.history.replaceState(null, '', '/')
        expect(matchBox()).toBeNull()
    })

    it('an older backend says nothing about it', async () => {
        fetchInvitation.mockResolvedValue({ invitation: null, talking: [], hello: null, unread: 0, unread_room: null })
        await open()
        await wait(3000)
        expect(matchBox()).toBeNull()
    })
})
