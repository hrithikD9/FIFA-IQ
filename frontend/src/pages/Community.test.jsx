// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CommunityGuard from '../components/CommunityGuard'
import { NotificationsContextObject } from '../context/useNotifications'
import { endMute } from '../services/commentsApi'
import { forgetUnread, useUnread, wayToUnread } from '../utils/unread'
import Community from './Community'
import { asked, confirm, render } from '../test/confirm'

const api = vi.hoisted(() => Object.fromEntries(['fetchRooms', 'searchRooms', 'openClubRoom', 'joinRoom', 'leaveRoom', 'fetchMessages', 'postMessage', 'deleteMessage', 'addReaction', 'removeReaction', 'reportMessage', 'removeMessage', 'muteMessageAuthor', 'setRoomState', 'requestRoom', 'takeRequestBack', 'markRead', 'sendTyping', 'fetchPeople'].map((k) => [k, vi.fn()])))
vi.mock('../services/communityApi', () => api)
const role = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('../services/profileApi', () => ({ fetchRole: role.fetch }))
const CLUBS = vi.hoisted(() => [
    { id: 81, name: 'FC Barcelona', short_name: 'Barça', league: 'La Liga', logo_url: 'https://crests.test/81.png' },
    { id: 5, name: 'FC Bayern München', short_name: 'Bayern', league: 'Bundesliga', logo_url: 'https://crests.test/5.png' },
])
vi.mock('../services/teamApi', () => ({ fetchTeams: vi.fn(async () => CLUBS) }))
const card = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('../services/fansApi', () => ({ fetchMessageAuthorCard: card.fetch }))
vi.mock('../services/commentsApi', () => ({ hideProfile: vi.fn(), showProfile: vi.fn(), endMute: vi.fn() }))
const emojiBox = vi.hoisted(() => ({ props: null, broken: false }))
vi.mock('../components/community/EmojiBox', () => ({
    get default() {
        if (emojiBox.broken) throw new Error('Failed to fetch')
        return (props) => {
            emojiBox.props = props
            return <div role="dialog" aria-label="Choose an emoji" />
        }
    },
}))
const auth = vi.hoisted(() => ({ value: null }))
vi.mock('../context/useAuth', () => ({ useAuth: () => auth.value }))

const refused = (status, detail) => Object.assign(new Error(detail), { status, body: { detail } })
const NOT_AVAILABLE = refused(404, "Community isn't available.")
const room = (id, extra) => ({ id, kind: 'club', state: 'open', club_id: null, name: null, joined: false, channel: null, members: 2, online: 4, last_message_id: null, typing: true, mentions: true, you: 'my-key', ...extra })
let general, barca, bayern, messages, muted, channels, wide

const fan = (key, name, club_id = null) => ({ key, name, avatar: null, club_id })
const PEOPLE = [fan('k1', 'Hrithik', 81), fan('k2', 'Hrithik'), fan('k3', 'Ana Díaz'), fan('k4', 'হৃত্বিক দেব')]
const message = (id, author, body, extra) => ({ id, body, author_name: author, author_avatar: null, author_club_id: null, created_at: new Date(Date.now() - 60_000).toISOString(), is_mine: false, reactions: {}, my_reactions: [], hidden_reports: null, ...extra })
const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-26T12:00:00Z') })
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    confirm.mockReturnValue(true)
    window.HTMLCanvasElement.prototype.getContext = () => null // jsdom can't draw
    wide = true
    window.matchMedia = (query) => ({ matches: query.includes('min-width') && wide, addEventListener: () => {}, removeEventListener: () => {} })
    channels = []
    auth.value = {
        user: { id: 'abcd1234', fullName: 'Me', favoriteClub: { id: 81 } },
        supabase: {
            realtime: { setAuth: async () => {} },
            removeChannel: vi.fn(async (ch) => channels.splice(channels.indexOf(ch), 1)),
            channel: (topic) => {
                const ch = { topic, events: {}, on: (_, { event }, cb) => Object.assign(ch, { events: { ...ch.events, [event]: cb } }), subscribe: (cb) => Object.assign(ch, { status: cb }) }
                channels.push(ch)
                return ch
            },
        },
    }
    general = room(1, { kind: 'general', joined: false, channel: 'room:g', members: null, online: 12 })
    barca = room(2, { club_id: 81, joined: true, channel: 'room:b', online: 3 })
    bayern = room(3, { club_id: 5, members: 7 })
    messages = { 1: [message(10, 'Ana', 'Hello all')], 2: [], 3: [message(20, 'Ben', 'Servus')] }
    muted = null
    Object.values(api).forEach((f) => f.mockReset())
    api.fetchRooms.mockImplementation(async () => ({ rooms: [general, barca, bayern].map((r) => ({ ...r, last_message_id: messages[r.id].at(-1)?.id ?? null })) }))
    api.fetchMessages.mockImplementation(async (id, before = Infinity) => {
        const found = [general, barca, bayern].find((r) => r.id === id)
        if (!found) throw refused(id ? 404 : 422, "That room isn't there.")
        if (found.state === 'closed') throw refused(409, 'This room is closed.')
        const page = messages[id].filter((m) => m.id < before).slice(-50)
        return { room: { ...found }, messages: page.toReversed(), more: page.length === 50, muted_until: muted }
    })
    api.markRead.mockResolvedValue(null)
    api.sendTyping.mockResolvedValue(null)
    api.fetchPeople.mockResolvedValue({ people: PEOPLE })
    forgetUnread()
    role.fetch.mockReset()
    role.fetch.mockResolvedValue({ role: 'admin', can_moderate: true, community: true })
})
afterEach(() => {
    cleanup() // closing a room also marks it as read
    vi.useRealTimers()
    vi.restoreAllMocks()
})

const open = async (path = '/community') => {
    render(
        <MemoryRouter initialEntries={[path]}>
            <Routes>
                <Route path="/community/:roomId?" element={<CommunityGuard><Community /></CommunityGuard>} />
            </Routes>
        </MemoryRouter>,
    )
    await wait(1)
    await wait(1)
}
const Browser = () => {
    const navigate = useNavigate()
    return <button data-testid="back" data-place={useLocation().pathname} onClick={() => navigate(-1)} />
}
const place = () => screen.getByTestId('back').dataset.place
/** As by tapping something on another page that leads to unread messages. */
const come = async (room) => {
    const { to, state } = wayToUnread(room)
    render(
        <MemoryRouter initialEntries={['/results', { pathname: to, state }]} initialIndex={1}>
            <Browser />
            <Routes>
                <Route path="/community/:roomId?" element={<CommunityGuard><Community /></CommunityGuard>} />
                <Route path="*" element={<p>Another page</p>} />
            </Routes>
        </MemoryRouter>,
    )
    await wait(1)
    await wait(1)
}
const joined = async (i = -1) => {
    await act(async () => channels.at(i).status('SUBSCRIBED'))
    await wait(1)
}
const live = (payload, event = 'update') => act(async () => channels.at(-1).events[event]({ payload }))
const press = async (name) => {
    await act(async () => fireEvent.click(typeof name === 'string' || name instanceof RegExp ? screen.getByRole('button', { name }) : name))
    await wait(1)
}
const box = () => screen.queryByRole('textbox', { name: /^Message to/ })
const type = (text) => fireEvent.change(box(), { target: { value: text } })
const send = async (text) => {
    type(text)
    await press('Send')
}
const shown = () => [...document.querySelectorAll('[data-id]')].map((el) => Number(el.dataset.id))

describe('who may see it', () => {
    it.each([['a fan', { community: false }], ['an older backend’s answer', {}]])('for %s the page isn’t there, and nothing is asked', async (_, answer) => {
        role.fetch.mockResolvedValue({ role: 'user', can_moderate: false, ...answer })
        await open('/community/2')
        expect(screen.getByRole('heading', { name: 'Page not found' })).toBeTruthy()
        for (const call of Object.values(api)) expect(call).not.toHaveBeenCalled()
        expect(channels).toHaveLength(0)
    })

    it('says so, and stops asking, when it is closed to them meanwhile', async () => {
        await open()
        await joined()
        api.fetchRooms.mockRejectedValue(NOT_AVAILABLE)
        api.fetchMessages.mockRejectedValue(NOT_AVAILABLE)
        await live({}, 'moved')
        await wait(2000)
        expect(screen.getByRole('heading', { name: 'Community isn’t available' })).toBeTruthy()
        expect(channels).toHaveLength(0)
        const calls = api.fetchRooms.mock.calls.length
        await wait(300_000)
        expect(api.fetchRooms).toHaveBeenCalledTimes(calls)
    })
})

describe('the rooms', () => {
    it('shows mine with how many of 3, and the others with Join; General is open', async () => {
        await open()
        const mine = screen.getByRole('region', { name: 'Your rooms' })
        expect(within(mine).getAllByRole('link').map((a) => a.textContent)).toEqual(['General12 online· everyone', 'Barça3 online· joined'])
        expect(within(mine).getByText('1 of 3 club rooms')).toBeTruthy()
        expect(screen.getAllByRole('button', { name: /^Join/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['Join Bayern'])
        expect(within(mine).getByRole('link', { name: /General/ }).getAttribute('aria-current')).toBe('page')
        expect(within(screen.getByRole('region', { name: 'Other clubs' })).getByRole('link').textContent).toBe('Bayern4 online· 7 members')
        expect(screen.getByRole('heading', { name: 'General', level: 2 })).toBeTruthy()
        expect([...document.querySelectorAll('li img')].map((i) => i.getAttribute('src'))).toEqual(CLUBS.map((c) => c.logo_url))
    })

    it('shows no number while it isn’t known', async () => {
        for (const r of [general, barca, bayern]) r.online = null
        await open()
        expect(screen.queryByText(/online/)).toBeNull()
    })

    it('has my favourite club in its own place until I join', async () => {
        Object.assign(barca, { id: null, joined: false, channel: null, members: 0 })
        messages.null = []
        await open()
        const favourite = screen.getByRole('region', { name: 'Your favourite club' })
        expect(within(favourite).getByText('· no members yet')).toBeTruthy()
        api.openClubRoom.mockImplementation(async () => Object.assign(barca, { id: 2 }))
        api.joinRoom.mockImplementation(async () => Object.assign(barca, { joined: true, channel: 'room:b', members: 1 }))
        await press('Join Barça')
        expect([api.openClubRoom.mock.calls, api.joinRoom.mock.calls]).toEqual([[[81]], [[2]]])
        expect(screen.queryByRole('region', { name: 'Your favourite club' })).toBeNull()
        expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Barça', level: 2 }))
    })

    it('says why I can’t join a fourth', async () => {
        await open()
        api.joinRoom.mockRejectedValue(refused(409, 'You can be in 3 club rooms. Leave one to join this one.'))
        await press('Join Bayern')
        expect(screen.getByRole('alert').textContent).toBe('You can be in 3 club rooms. Leave one to join this one.')
        expect(screen.getByRole('heading', { name: 'General', level: 2 })).toBeTruthy()
    })

    it('finds any other club, and opens its room without joining', async () => {
        await open()
        api.searchRooms.mockResolvedValue({ rooms: [{ ...bayern, id: null, members: 0 }] })
        fireEvent.change(screen.getByRole('searchbox', { name: 'Find a club' }), { target: { value: ' bay' } })
        await wait(200)
        expect(api.searchRooms).not.toHaveBeenCalled()
        await wait(200)
        expect(api.searchRooms).toHaveBeenCalledWith('bay', expect.anything())
        api.openClubRoom.mockResolvedValue(bayern)
        await press(within(screen.getByRole('region', { name: 'Clubs found' })).getByRole('button', { name: /^Bayern/ }))
        expect(screen.getByRole('heading', { name: 'Bayern', level: 2 })).toBeTruthy()
        expect(api.joinRoom).not.toHaveBeenCalled()

        api.searchRooms.mockResolvedValue({ rooms: [] })
        fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzz' } })
        await wait(400)
        expect(screen.getByText('No club found for “zzz”.')).toBeTruthy()
    })

    it('says that it couldn’t load, and tries again', async () => {
        const works = api.fetchRooms.getMockImplementation()
        api.fetchRooms.mockRejectedValue(refused(503, 'x'))
        await open()
        expect(screen.getByText("Couldn't load the rooms")).toBeTruthy()
        api.fetchRooms.mockImplementation(works)
        await press('Try again')
        expect(screen.getByText('Your rooms')).toBeTruthy()
    })

    it('asks once a minute, only while the tab is visible', async () => {
        await open()
        await joined()
        await wait(120_000)
        expect(api.fetchRooms).toHaveBeenCalledTimes(3)
        const loads = api.fetchMessages.mock.calls.length
        const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
        document.dispatchEvent(new Event('visibilitychange'))
        await wait(600_000)
        expect(api.fetchRooms).toHaveBeenCalledTimes(3)
        visible.mockRestore()
        document.dispatchEvent(new Event('visibilitychange'))
        await wait(1)
        expect(api.fetchRooms).toHaveBeenCalledTimes(4)
        expect(api.fetchMessages).toHaveBeenCalledTimes(loads) // live, and nothing was missed
    })
})

describe('on a phone', () => {
    it('shows the list first, without listening to a room; then the room, with a way back', async () => {
        wide = false
        await open()
        expect(channels).toHaveLength(0)
        expect(screen.queryByRole('heading', { name: 'General' })).toBeNull()
        expect(document.querySelector('[aria-current]')).toBeNull()
        await act(async () => fireEvent.click(screen.getByRole('link', { name: /Barça/ })))
        await wait(1)
        expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Barça', level: 1 }))
        expect(screen.queryByText('Your rooms')).toBeNull()
        await act(async () => fireEvent.click(screen.getByRole('link', { name: 'Back to the rooms' })))
        expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Community', level: 1 }))
        expect(channels).toHaveLength(0)
    })
})

describe('a room', () => {
    it('loads the messages again once it is listening, so that none is missed in between', async () => {
        await open()
        expect(shown()).toEqual([10])
        expect(screen.getByText('Connecting…')).toBeTruthy()
        messages[1].push(message(11, 'Ben', 'In between'))
        await joined()
        expect(shown()).toEqual([10, 11])
        expect(screen.getByText('Live')).toBeTruthy()
    })

    it('shows live messages once, says who wrote them, and removes deleted ones', async () => {
        await open()
        await joined()
        expect(screen.getAllByRole('status').at(-3).textContent).toBe('') // what was there isn't read out
        await live({ messages: [message(11, 'Ben', 'নতুন বার্তা', { is_mine: undefined })], removed: [] })
        await live({ messages: [message(11, 'Ben', 'নতুন বার্তা', { is_mine: undefined })], removed: [] })
        expect(shown()).toEqual([10, 11])
        const status = screen.getAllByRole('status').at(-3) // the last two say who is typing, and who can be mentioned
        expect([status.textContent, status.getAttribute('lang')]).toEqual(['Ben: নতুন বার্তা', 'bn'])
        messages[1] = []
        await live({ messages: [], removed: [10] })
        expect(shown()).toEqual([11])
    })

    it('asks the server about a live message with my own name: it may be from another tab', async () => {
        await open()
        await joined()
        messages[1].push(message(11, 'Me', 'From my phone', { is_mine: true }))
        await live({ messages: [message(11, 'Me', 'From my phone', { is_mine: undefined })], removed: [] })
        await wait(1)
        expect(screen.getByText('You')).toBeTruthy()
    })

    it('follows the room to its new channel, without missing a message', async () => {
        await open('/community/2')
        await joined()
        barca.channel = 'room:new'
        await live({}, 'moved')
        await wait(1100)
        expect(channels.map((c) => c.topic)).toEqual(['room:new'])
        messages[2].push(message(30, 'Ben', 'While it moved'))
        await joined()
        expect(shown()).toEqual([30])
    })

    it('finds a new channel, a new message and a change of the room with the check once a minute', async () => {
        await open('/community/2')
        await joined()
        messages[2].push(message(30, 'Ben', 'Was lost'))
        await wait(60_000)
        expect(shown()).toEqual([30])
        barca.channel = 'room:new'
        await wait(60_000)
        expect(channels.map((c) => c.topic)).toEqual(['room:new'])
        await joined()
        barca.state = 'read_only'
        await wait(60_000)
        expect(box()).toBeNull()
    })

    it('without Realtime says so, and shows new messages within a minute', async () => {
        await open('/community/2')
        await act(async () => channels[0].status('CHANNEL_ERROR'))
        expect(screen.getByText(/^Not live right now/)).toBeTruthy()
        auth.value.supabase.channel = () => ({ on() { return this }, subscribe() {} })
        messages[2].push(message(29, 'Ben', 'Deleted soon'), message(30, 'Ben', 'By the minute'))
        await wait(60_000)
        expect(shown()).toEqual([29, 30])
        messages[2].shift()
        await wait(60_000)
        expect(shown()).toEqual([30])
    })

    it('loads what is missing after a long time without the channel', async () => {
        const many = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => message(from + i, 'Ben', `#${from + i}`))
        messages[2] = many(1, 50)
        await open('/community/2')
        await joined()
        messages[2].push(...many(51, 180))
        await act(async () => channels[0].status('CLOSED'))
        await wait(2100)
        await joined()
        await wait(10)
        expect(shown()).toEqual(messages[2].map((m) => m.id))
    })

    it('closes the gap later if the load after joining fails', async () => {
        const all = Array.from({ length: 121 }, (_, i) => message(i + 1, 'Ben', `#${i + 1}`))
        messages[2] = all.slice(0, 1)
        await open('/community/2')
        messages[2] = all.slice(0, 120)
        api.fetchMessages.mockRejectedValueOnce(refused(503, 'Not now.'))
        await joined()
        messages[2] = all
        await live({ messages: [all[120]], removed: [] })
        expect(shown()).toEqual([1, 121])
        await wait(60_000)
        expect(shown()).toEqual(all.map((m) => m.id))
    })

    it('loads older messages when asked', async () => {
        messages[2] = Array.from({ length: 70 }, (_, i) => message(i + 1, 'Ben', `#${i + 1}`))
        await open('/community/2')
        expect(shown()[0]).toBe(21)
        await press('Older messages')
        expect(api.fetchMessages).toHaveBeenLastCalledWith(2, 21)
        expect(shown()).toHaveLength(70)
        expect(screen.queryByRole('button', { name: 'Older messages' })).toBeNull()
        expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Messages in Barça' }))
    })

    it('has the day, the time, and the full date for each message', async () => {
        messages[1] = [message(8, 'Ana', 'a', { created_at: '2026-12-20T12:00:00Z' }), message(9, 'Ana', 'b', { created_at: '2026-12-25T12:00:00Z' }), message(10, 'Ana', 'c')]
        await open()
        const days = [...document.querySelectorAll('ol > li:not([data-id])')].map((li) => li.textContent)
        expect([days.length, ...days.slice(1)]).toEqual([3, 'Yesterday', 'Today'])
        expect(days[0]).toMatch(/2026/)
        const time = document.querySelector('[data-id="8"] time')
        expect([time.dateTime, time.title]).toEqual(['2026-12-20T12:00:00Z', expect.stringMatching(/2026/)])
        expect(time.textContent).toMatch(/\d{1,2}:\d{2}/)
    })

    it('deletes my own message after asking, and nobody else’s', async () => {
        messages[1].push(message(11, 'Me', 'Oops', { is_mine: true }))
        await open()
        expect(screen.getAllByRole('button', { name: /Delete/ })).toHaveLength(1)
        confirm.mockReturnValueOnce(false)
        await press(/Delete your message/)
        expect(asked.at(-1)).toMatchObject({ action: 'Delete', danger: true })
        expect(api.deleteMessage).not.toHaveBeenCalled()
        api.deleteMessage.mockRejectedValueOnce(refused(503, 'Not now.'))
        await press(/Delete your message/)
        expect(screen.getByRole('alert').textContent).toBe('Not now.')
        api.deleteMessage.mockRejectedValueOnce(refused(404, 'gone')) // already deleted in another tab
        await press(/Delete your message/)
        expect(api.deleteMessage).toHaveBeenLastCalledWith(11)
        expect(shown()).toEqual([10])
    })
})

describe('the message box', () => {
    it('sends with the button and with Enter, not while composing a word or with Shift', async () => {
        api.postMessage.mockImplementation(async (id, body) => message(50 + api.postMessage.mock.calls.length, 'Me', body, { is_mine: true }))
        await open()
        await joined()
        await send('  Hi  ')
        expect(api.postMessage).toHaveBeenLastCalledWith(1, 'Hi', [])
        expect([box().value, shown()]).toEqual(['', [10, 51]])
        type('আমি')
        expect(box().getAttribute('lang')).toBe('bn')
        fireEvent.keyDown(box(), { key: 'Enter', isComposing: true })
        fireEvent.keyDown(box(), { key: 'Enter', shiftKey: true })
        expect(api.postMessage).toHaveBeenCalledTimes(1)
        await act(async () => fireEvent.keyDown(box(), { key: 'Enter' }))
        expect(shown()).toEqual([10, 51, 52])
    })

    it('counts as the server does, and refuses more than 300', async () => {
        await open()
        type(' ' + '😀'.repeat(300))
        expect([screen.getByText('300/300'), screen.getByRole('button', { name: 'Send' }).disabled]).toEqual([expect.anything(), false])
        type('a'.repeat(301))
        expect(screen.getByRole('alert').textContent).toBe('Messages can be at most 300 characters.')
        expect([box().getAttribute('aria-invalid'), screen.getByRole('button', { name: 'Send' }).disabled]).toEqual(['true', true])
        fireEvent.keyDown(box(), { key: 'Enter' })
        expect(api.postMessage).not.toHaveBeenCalled()
    })

    it.each([
        [refused(429, 'You can send one message every 3 seconds.'), 'You can send one message every 3 seconds.'],
        [new TypeError('Failed to fetch'), 'We couldn’t reach the server. Check your connection and try again.'],
    ])('says why it wasn’t sent, and keeps the text (%s)', async (error, text) => {
        await open()
        api.postMessage.mockRejectedValue(error)
        await send('Hello')
        expect([screen.getByRole('alert').textContent, box().value]).toEqual([text, 'Hello'])
    })

    it('keeps what I write while the last message is on its way', async () => {
        let answer
        api.postMessage.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
        await open()
        await send('One')
        type('One and two')
        await act(async () => answer(message(51, 'Me', 'One', { is_mine: true })))
        expect(box().value).toBe('One and two')
    })

    it('can’t be used while I am muted, also if that happens now', async () => {
        await open()
        muted = new Date(Date.now() + 3600_000).toISOString()
        api.postMessage.mockRejectedValue(refused(403, 'A moderator has paused your commenting.'))
        await send('Hello')
        expect([box().readOnly, screen.getByRole('button', { name: 'Send' }).disabled]).toEqual([true, true])
        expect(screen.getByText(/paused your commenting. You can post again in about 1 hour/)).toBeTruthy()
    })
})

describe('states of a room', () => {
    it('empty', async () => {
        await open('/community/2')
        expect(screen.getByText('No messages yet')).toBeTruthy()
        expect(box()).toBeTruthy()
    })

    it('not joined: messages and "Join" instead of the box, not live; joining and leaving', async () => {
        await open('/community/3')
        expect([shown(), box(), channels.length]).toEqual([[20], null, 0])
        expect(screen.getByText('Not live until you join')).toBeTruthy()
        api.joinRoom.mockImplementation(async () => Object.assign(bayern, { joined: true, channel: 'room:y' }))
        await press(screen.getAllByRole('button', { name: 'Join Bayern' }).at(-1))
        expect(document.activeElement).toBe(box())
        expect(channels.map((c) => c.topic)).toEqual(['room:y'])
        expect(screen.getByText('2 of 3 club rooms')).toBeTruthy()
        api.leaveRoom.mockImplementation(async () => Object.assign(bayern, { joined: false, channel: null }))
        await press('Leave Bayern')
        expect([api.leaveRoom.mock.calls, box(), channels.length]).toEqual([[[3]], null, 0])
        expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Bayern', level: 2 }))
    })

    it('read-only', async () => {
        barca.state = 'read_only'
        await open('/community/2')
        expect(screen.getByText(/read-only right now: you can read it/)).toBeTruthy()
        expect(box()).toBeNull()
    })

    it('closed while I am in it: it can only be left', async () => {
        await open('/community/2')
        barca.state = 'closed'
        api.postMessage.mockRejectedValue(refused(409, 'This room is closed.'))
        await send('Hello')
        expect(screen.getByText('This room is closed')).toBeTruthy()
        expect([box(), channels.length]).toEqual([null, 0])
        expect(screen.getByRole('button', { name: 'Leave Barça' })).toBeTruthy()
    })

    it.each(['99', 'abc'])('not there (%s)', async (id) => {
        await open(`/community/${id}`)
        expect(screen.getByText('That room isn’t there any more. A match room is deleted 24 hours after its match.').closest('[role="status"]')).toBeTruthy()
        expect(screen.getByText('Your rooms')).toBeTruthy()
        await wait(120_000)
        expect(api.fetchMessages).toHaveBeenCalledTimes(1)
    })

    // As when a moderator is removed: 404 from the room, because all of Community is closed to them.
    it('a 404 shows only what is true, never "That room isn’t there" for a moment', async () => {
        await open('/community/2')
        await joined()
        let answer
        api.fetchMessages.mockRejectedValue(NOT_AVAILABLE)
        api.fetchRooms.mockImplementation(() => new Promise((resolve, reject) => (answer = { resolve, reject })))
        const said = []
        const watch = new MutationObserver(() => said.push(document.body.textContent))
        watch.observe(document.body, { childList: true, subtree: true, characterData: true })
        await live({}, 'moved')
        await wait(2000)
        expect(screen.getByText('Loading the messages…')).toBeTruthy()
        expect(channels).toHaveLength(0)
        await act(async () => answer.reject(NOT_AVAILABLE))
        await wait(1)
        watch.disconnect()
        expect(screen.getByRole('heading', { name: 'Community isn’t available' })).toBeTruthy()
        expect(said.length).toBeGreaterThan(1)
        expect(said.filter((text) => /isn’t there|not found/.test(text))).toEqual([])
    })

    it('also while the check once a minute is on its way', async () => {
        await open('/community/2')
        await joined()
        const answers = []
        api.fetchMessages.mockRejectedValue(NOT_AVAILABLE)
        api.fetchRooms.mockImplementation(() => new Promise((_, reject) => answers.push(reject)))
        await live({}, 'moved')
        await wait(60_000)
        expect(answers).toHaveLength(2)
        await act(async () => answers[0](NOT_AVAILABLE))
        expect([screen.getByText('Loading the messages…') != null, screen.queryByText("Couldn't load the messages")]).toEqual([true, null])
        await act(async () => answers[1](NOT_AVAILABLE))
        expect(screen.getByRole('heading', { name: 'Community isn’t available' })).toBeTruthy()
    })

    it('a 404 when it can’t be asked whether Community is still there: an error, and "Try again"', async () => {
        await open('/community/2')
        const works = [api.fetchMessages, api.fetchRooms].map((f) => f.getMockImplementation())
        api.fetchMessages.mockRejectedValue(NOT_AVAILABLE)
        api.fetchRooms.mockRejectedValue(refused(503, 'Not now.'))
        await wait(60_000)
        barca.channel = 'room:new'
        await live({}, 'moved')
        await wait(2000)
        expect(screen.getByText("Couldn't load the messages")).toBeTruthy()
        expect(screen.queryByText('That room isn’t there')).toBeNull()
        api.fetchMessages.mockImplementation(works[0])
        api.fetchRooms.mockImplementation(works[1])
        await press('Try again')
        expect(box()).toBeTruthy()
    })

    it('loading, then an error with "Try again"', async () => {
        const works = api.fetchMessages.getMockImplementation()
        let fail
        api.fetchMessages.mockImplementation(() => new Promise((_, reject) => (fail = reject)))
        await open('/community/2')
        expect(screen.getByText('Loading the messages…')).toBeTruthy()
        await act(async () => fail(refused(503, 'Not now.')))
        expect(screen.getByText("Couldn't load the messages")).toBeTruthy()
        api.fetchMessages.mockImplementation(works)
        await press('Try again')
        expect(screen.getByText('No messages yet')).toBeTruthy()
    })

    it('a failed quiet reload changes nothing on the page', async () => {
        await open()
        await joined()
        api.fetchMessages.mockRejectedValue(refused(503, 'Not now.'))
        await live({}, 'moved')
        await wait(2000)
        expect([shown(), screen.queryByRole('alert')]).toEqual([[10], null])
    })
})

describe('reactions', () => {
    const row = (id = 10) => document.querySelector(`[data-id="${id}"]`)
    const chips = (id) => [...row(id).querySelectorAll('[data-given], [role="img"]')].map((el) => `${el.getAttribute('aria-label')}${el.getAttribute('aria-pressed') === 'true' ? ' (mine)' : ''}`)
    const toggle = (id) => row(id).querySelector('[aria-label^="React to"], [aria-label="Close the reactions"]')

    it('gives one from the choice of five, and takes it back with a tap; the row is there from the start', async () => {
        await open()
        await joined()
        expect([chips(), toggle().getAttribute('aria-label')]).toEqual([[], 'React to Ana’s message'])
        await press(toggle())
        expect([...row().querySelectorAll('[aria-pressed]')].map((b) => b.getAttribute('aria-label'))).toEqual(['Football', 'Fire', 'Clap', 'Laugh', 'Wow'])
        let answer
        api.addReaction.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
        await press('Fire')
        expect(api.addReaction.mock.calls).toEqual([[10, 'fire']])
        expect([chips(), toggle().getAttribute('aria-expanded')]).toEqual([['Fire: 1 (mine)'], 'false']) // at once
        await act(async () => answer({ id: 10, reactions: { ball: 4, fire: 3 } }))
        expect(chips()).toEqual(['Football: 4', 'Fire: 3 (mine)'])
        api.removeReaction.mockResolvedValue({ id: 10, reactions: { ball: 4, fire: 2 } })
        await press('Fire: 3')
        expect(api.removeReaction.mock.calls).toEqual([[10, 'fire']])
        expect(chips()).toEqual(['Football: 4', 'Fire: 2'])
    })

    it('another one replaces mine: one per person and message', async () => {
        messages[1] = [message(10, 'Ana', 'Hello', { reactions: { ball: 2, wow: 1 }, my_reactions: ['ball'] })]
        await open()
        await joined()
        let answer
        api.addReaction.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
        await press('Wow: 1')
        expect(chips()).toEqual(['Football: 1', 'Wow: 2 (mine)']) // at once
        await act(async () => answer({ id: 10, reactions: { ball: 1, wow: 2 } }))
        expect(chips()).toEqual(['Football: 1', 'Wow: 2 (mine)'])
        await press(toggle())
        await press('Clap')
        expect(chips()).toEqual(['Football: 1', 'Clap: 1 (mine)', 'Wow: 1'])
        await act(async () => answer({ id: 10, reactions: { ball: 1, wow: 1, clap: 1 } }))
        expect([api.addReaction.mock.calls, api.removeReaction.mock.calls]).toEqual([[[10, 'wow'], [10, 'clap']], []])
    })

    it('of several quick taps the last one counts, one request at a time', async () => {
        messages[1] = [message(10, 'Ana', 'Hello', { reactions: { ball: 1, wow: 1, fire: 1 } })]
        await open()
        await joined()
        const answers = []
        api.addReaction.mockImplementation((id, emoji) => new Promise((resolve) => answers.push(() => resolve({ id, reactions: { ball: 1, wow: 1, fire: 1, [emoji]: 2 } }))))
        await press('Football: 1')
        await press('Wow: 1')
        await press('Fire: 1')
        expect([chips(), api.addReaction.mock.calls]).toEqual([['Football: 1', 'Fire: 2 (mine)', 'Wow: 1'], [[10, 'ball']]])
        await act(async () => answers[0]())
        expect(api.addReaction.mock.calls).toEqual([[10, 'ball'], [10, 'fire']])
        api.removeReaction.mockResolvedValue({ id: 10, reactions: { ball: 1, wow: 1, fire: 1 } })
        await press('Fire: 2') // the same one again, before the answer: takes it back
        await act(async () => answers[1]())
        expect([chips(), api.addReaction.mock.calls.length, api.removeReaction.mock.calls]).toEqual([['Football: 1', 'Fire: 1', 'Wow: 1'], 2, [[10, 'fire']]])
    })

    it('if replacing fails, mine is as it was', async () => {
        messages[1] = [message(10, 'Ana', 'Hello', { reactions: { ball: 1, wow: 1 }, my_reactions: ['ball'] })]
        await open()
        await joined()
        api.addReaction.mockRejectedValue(refused(503, 'Not now.'))
        await press('Wow: 1')
        expect(chips()).toEqual(['Football: 1 (mine)', 'Wow: 1'])
    })

    it('shows live numbers, and keeps which are mine', async () => {
        messages[1] = [message(10, 'Ana', 'Hello', { reactions: { ball: 1 }, my_reactions: ['ball'] })]
        await open()
        await joined()
        await live({ messages: [message(11, 'Ben', 'New')], removed: [], reactions: { 10: { ball: 5, wow: 1 }, 11: { clap: 2 }, 999: { fire: 1 } } })
        expect([chips(10), chips(11)]).toEqual([['Football: 5 (mine)', 'Wow: 1'], ['Clap: 2']])
        await live({ messages: [], removed: [], reactions: { 10: {} } })
        expect(chips(10)).toEqual([])
    })

    it('a load that began before a live number doesn’t put the old one back', async () => {
        await open()
        await joined()
        let answer
        api.fetchMessages.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
        await live({}, 'moved')
        await wait(1100)
        await live({ messages: [], removed: [], reactions: { 10: { fire: 2 } } })
        await act(async () => answer({ room: general, messages: [message(10, 'Ana', 'Hello')], more: false, muted_until: null }))
        expect(chips()).toEqual(['Fire: 2'])
        api.fetchMessages.mockResolvedValue({ room: general, messages: [message(10, 'Ana', 'Hello', { reactions: { fire: 3 }, my_reactions: ['fire'] })], more: false, muted_until: null })
        await live({}, 'moved') // a later load knows better
        await wait(1100)
        expect(chips()).toEqual(['Fire: 3 (mine)'])
    })

    it('only numbers on my own message', async () => {
        messages[1] = [message(10, 'Me', 'Hello', { is_mine: true, reactions: { laugh: 2 } })]
        await open()
        expect(chips()).toEqual(['Laugh: 2'])
        expect([...row().querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual([expect.stringMatching(/^Delete your message/)])
    })

    it.each([
        ['muted', () => (muted = '2026-12-26T14:00:00Z')],
        ['in a room I haven’t joined', () => (barca.joined = false)],
        ['in a read-only room', () => (barca.state = 'read_only')],
    ])('%s: I can only take mine back, and still report', async (_, change) => {
        change()
        messages[2] = [message(10, 'Ana', 'Hello', { reactions: { ball: 3, fire: 1 }, my_reactions: ['fire'] })]
        await open('/community/2')
        expect(toggle()).toBeNull()
        expect([...row().querySelectorAll('[data-given]')].map((b) => b.disabled)).toEqual([true, false])
        expect(screen.getByRole('button', { name: 'Report message by Ana' })).toBeTruthy()
    })

    it('says why it failed, and shows it as it was', async () => {
        await open()
        await joined()
        api.addReaction.mockRejectedValue(refused(429, 'Too many reactions at once. Try again in a minute.'))
        await press(toggle())
        await press('Wow')
        expect(within(row()).getByRole('alert').textContent).toBe('Too many reactions at once. Try again in a minute.')
        expect(chips()).toEqual([])
    })

    it('if I was muted meanwhile, the page knows then', async () => {
        await open()
        await joined()
        muted = '2026-12-26T14:00:00Z'
        api.addReaction.mockRejectedValue(refused(403, 'A moderator has paused your commenting.'))
        await press(toggle())
        await press('Wow')
        expect(toggle()).toBeNull()
    })

    it('a message that is gone goes here too, also far up', async () => {
        messages[1] = Array.from({ length: 70 }, (_, i) => message(i + 1, 'Ana', `Text ${i + 1}`))
        await open()
        await joined()
        await press('Older messages')
        messages[1] = messages[1].filter((m) => m.id !== 5)
        api.addReaction.mockRejectedValue(refused(404, 'That message is no longer there.'))
        await press(toggle(5))
        await press('Wow')
        expect([shown().length, shown().includes(5)]).toEqual([69, false])
    })

    it('works with the keyboard: Escape closes the choice, and the focus never gets lost', async () => {
        await open()
        await joined()
        toggle().focus()
        await press(toggle())
        const clap = screen.getByRole('button', { name: 'Clap' })
        clap.focus()
        fireEvent.keyDown(clap, { key: 'Escape' })
        expect(document.activeElement).toBe(toggle())
        await press(toggle())
        api.addReaction.mockResolvedValue({ id: 10, reactions: { clap: 1 } })
        screen.getByRole('button', { name: 'Clap' }).focus()
        await press('Clap')
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Clap: 1' }))
        api.removeReaction.mockResolvedValue({ id: 10, reactions: {} })
        await press('Clap: 1')
        expect(document.activeElement).toBe(toggle())
    })
})

describe('any emoji as a reaction', () => {
    const row = () => document.querySelector('[data-id="10"]')
    const chips = () => [...row().querySelectorAll('[data-given]')].map((el) => `${el.getAttribute('aria-label')}${el.getAttribute('aria-pressed') === 'true' ? ' (mine)' : ''}`)
    const openBox = async () => {
        await press('React to Ana’s message')
        await press('All emoji')
    }
    const pick = (sign) => act(async () => {
        emojiBox.props.onClose()
        emojiBox.props.onPick(sign)
    })
    beforeEach(() => {
        emojiBox.broken = false
        messages[1] = [message(10, 'Ana', 'Hello', { reactions: { ball: 1 }, my_reactions: ['ball'] })]
        api.addReaction.mockImplementation(async (id, emoji) => ({ id, reactions: { [emoji]: 1 } }))
        const answer = api.fetchRooms.getMockImplementation()
        api.fetchRooms.mockImplementation(async () => ({ ...(await answer()), left_out: ['🖕'] }))
    })

    it('“+” opens the box, and what is picked there replaces mine', async () => {
        await open()
        await openBox()
        expect([Boolean(screen.getByRole('dialog', { name: 'Choose an emoji' })), emojiBox.props.leftOut]).toEqual([true, ['🖕']])
        await pick('🇧🇩')
        expect([api.addReaction.mock.calls, chips(), screen.queryByRole('dialog')]).toEqual([[[10, '🇧🇩']], ['🇧🇩: 1 (mine)'], null])
        expect(screen.queryByRole('button', { name: 'All emoji' })).toBeNull()
        await openBox()
        await pick('🔥') // a quick one goes by its name
        expect([api.addReaction.mock.calls[1], chips()]).toEqual([[10, 'fire'], ['Fire: 1 (mine)']])
    })

    it('mine again from the box changes nothing; closing it keeps the quick ones open', async () => {
        await open()
        await openBox()
        await act(async () => emojiBox.props.onClose())
        expect(screen.getByRole('button', { name: 'All emoji' })).toBeTruthy()
        await press('All emoji')
        await pick('⚽')
        expect([api.addReaction.mock.calls, api.removeReaction.mock.calls, chips()]).toEqual([[], [], ['Football: 1 (mine)']])
        expect(screen.queryByRole('button', { name: 'All emoji' })).toBeNull()
    })

    it('says so if the box can’t be loaded', async () => {
        await open()
        emojiBox.broken = true
        await openBox()
        expect(within(row()).getByRole('alert').textContent).toMatch(/^Couldn’t load the emoji/)
        emojiBox.broken = false
        await press('All emoji')
        expect([Boolean(screen.getByRole('dialog', { name: 'Choose an emoji' })), within(row()).queryByRole('alert')]).toEqual([true, null])
    })

    it('shows ten different ones, and all of them on request, also on my own message', async () => {
        const many = Object.fromEntries([...'🍎🍇🍓🍒🍋🍉🍐🍊🥝🥭🍍🥥'].map((e, i) => [e, i + 1]))
        messages[1] = [message(10, 'Ana', 'Hello', { reactions: many, my_reactions: ['🍎'] }), message(11, 'Me', 'Mine', { is_mine: true, reactions: many })]
        await open()
        expect([chips().length, chips().includes('🍎: 1 (mine)')]).toEqual([10, true])
        await press(within(row()).getByRole('button', { name: 'Show 2 more reactions' }))
        expect(chips()).toHaveLength(12)
        await press('Show fewer reactions')
        expect(chips()).toHaveLength(10)
        const mine = within(document.querySelector('[data-id="11"]'))
        expect(mine.getAllByRole('img')).toHaveLength(10)
        await press(mine.getByRole('button', { name: 'Show 2 more reactions' }))
        expect(mine.getAllByRole('img')).toHaveLength(12)
    })
})

describe('unread messages', () => {
    const badge = (name) => within(screen.getByRole('link', { name })).queryByText(/unread message/)?.textContent ?? null
    const Count = () => {
        const { unread, unread_room: room } = useUnread()
        return <output>{unread + (room ? ` in ${room}` : '')}</output>
    }
    const button = () => {
        const { container, unmount } = render(<Count />)
        const n = container.textContent
        unmount()
        return n
    }
    const tab = async (state) => {
        vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
        await act(async () => fireEvent(document, new Event('visibilitychange')))
        await wait(1)
    }

    it('a number next to each of my rooms, none for the open one; the button counts General and my club rooms', async () => {
        messages[2] = [message(30, 'Ben', 'Hi')]
        Object.assign(general, { unread: 4 })
        Object.assign(barca, { unread: 10 })
        await open()
        expect([badge(/^General/), badge(/Barça/), badge(/Bayern/)]).toEqual([null, 'more than 9 unread messages', null])
        expect(screen.getByRole('link', { name: /Barça/ }).textContent).toContain('9+')
        expect(button()).toBe('10 in 2')
        await act(async () => fireEvent.click(screen.getByRole('link', { name: /Barça/ })))
        await wait(1)
        expect([badge(/^General/), badge(/Barça/), button()]).toEqual([null, null, '0']) // General was read too: it was open
        await wait(60_000) // the server hasn't heard yet: the list still has the old numbers
        expect([badge(/^General/), button()]).toEqual([null, '0'])
        barca.unread = 0
        general.unread = 1
        messages[1].push(message(11, 'Ben', 'News'))
        await wait(60_000)
        expect([badge(/^General/), button()]).toEqual(['1 unread message', '1 in 1'])
    })

    const roomShown = () => screen.queryByRole('region', { name: / room$/ })?.getAttribute('aria-label') ?? null
    const back = async () => {
        await act(async () => fireEvent.click(screen.getByTestId('back')))
        await wait(1)
    }

    it.each([[true, 'wide'], [false, 'a phone']])('unread in several rooms: the list, with no room open or read (wide: %s, %s)', async (isWide) => {
        wide = isWide
        Object.assign(general, { unread: 1 })
        Object.assign(barca, { unread: 2 })
        messages[2] = [message(30, 'Ben', 'Hi')]
        await come(null)
        await wait(61_000)
        expect([roomShown(), badge(/^General/), badge(/Barça/)]).toEqual([null, '1 unread message', '2 unread messages'])
        expect(Boolean(screen.queryByText('Pick a room'))).toBe(isWide)
        expect(button()).toBe('3') // in no one room
        expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Community' }))
        expect([api.fetchMessages.mock.calls.length, api.markRead.mock.calls.length, channels.length]).toEqual([0, 0, 0])
        await act(async () => fireEvent.click(screen.getByRole('link', { name: /^General/ })))
        await wait(1)
        expect([roomShown(), screen.queryByText('Pick a room')]).toEqual(['General room', null])
        await back()
        expect(roomShown()).toBe(null)
        await back()
        expect(place()).toBe('/results')
    })

    it('unread in one room: that room, and Back leads to the page before', async () => {
        Object.assign(barca, { unread: 2 })
        await come(2)
        expect(roomShown()).toBe('Barça room')
        expect(new Set(api.fetchMessages.mock.calls.flat())).toEqual(new Set([2])) // General isn’t opened on the way
        await back()
        expect(place()).toBe('/results')
    })

    it.each([
        ['is closed by now', () => Object.assign(barca, { state: 'closed' })],
        ['was left', () => Object.assign(barca, { joined: false })],
        ['is gone', () => Object.assign(barca, { id: 99 })],
    ])('a room that %s: the list instead, and Back leads to the page before', async (_, change) => {
        change()
        messages[99] = []
        await come(2)
        expect([place(), roomShown(), Boolean(screen.queryByText('Pick a room'))]).toEqual(['/community', null, true])
        await back()
        expect(place()).toBe('/results')
    })

    it('leaving the room later doesn’t close it', async () => {
        Object.assign(barca, { unread: 2 })
        await come(2)
        barca.joined = false
        await wait(61_000)
        expect([place(), roomShown()]).toEqual(['/community/2', 'Barça room'])
    })

    it('the button counts General for someone in no club room, but not after they have read it', async () => {
        wide = false
        messages[1] = [message(10, 'Ben', 'Hi')]
        Object.assign(general, { unread: 3 })
        Object.assign(barca, { joined: false, channel: null })
        await open('/community')
        expect([badge(/^General/), button()]).toEqual(['3 unread messages', '3 in 1'])
        await act(async () => fireEvent.click(screen.getByRole('link', { name: /^General/ })))
        await wait(1)
        expect(button()).toBe('0')
        await act(async () => fireEvent.click(screen.getByRole('link', { name: 'Back to the rooms' })))
        await wait(1)
        expect([badge(/^General/), button()]).toEqual([null, '0'])
    })

    it('opening a room marks it as read, then at most once a minute, and when it is closed', async () => {
        await open()
        await joined()
        expect(api.markRead.mock.calls).toEqual([[1, 10]])
        await live({ messages: [message(11, 'Ben', 'One')], removed: [], reactions: {} })
        await wait(30_000)
        await live({ messages: [message(12, 'Ben', 'Two')], removed: [], reactions: {} })
        await wait(20_000)
        expect(api.markRead).toHaveBeenCalledTimes(1)
        await wait(11_000)
        expect(api.markRead.mock.calls.slice(1)).toEqual([[1, 12]])
        await wait(120_000)
        expect(api.markRead).toHaveBeenCalledTimes(2) // nothing new
        await live({ messages: [message(13, 'Ben', 'Three')], removed: [], reactions: {} })
        await wait(1)
        await live({ messages: [message(14, 'Ben', 'Four')], removed: [], reactions: {} })
        messages[1].push(message(14, 'Ben', 'Four'))
        await act(async () => fireEvent.click(screen.getByRole('link', { name: /Barça/ })))
        await wait(1)
        expect(api.markRead.mock.calls.slice(2)).toEqual([[1, 13], [1, 14]])
    })

    it('what comes while the tab is hidden stays unread until I look', async () => {
        await open()
        await joined()
        await tab('hidden')
        await live({ messages: [message(11, 'Ben', 'News')], removed: [], reactions: {} })
        await wait(120_000)
        expect(api.markRead.mock.calls).toEqual([[1, 10]])
        messages[1].push(message(11, 'Ben', 'News'))
        await tab('visible')
        expect(api.markRead.mock.calls).toEqual([[1, 10], [1, 11]])
    })

    it('if marking fails, the next time tries again', async () => {
        api.markRead.mockRejectedValue(refused(503, 'Not now.'))
        await open()
        await joined()
        expect(api.markRead).toHaveBeenCalledTimes(1)
        await tab('hidden')
        expect(api.markRead.mock.calls).toEqual([[1, 10], [1, 10]])
    })

    it('a room I only look at isn’t marked, nor an empty one', async () => {
        await open('/community/3')
        await wait(61_000)
        expect(api.markRead).not.toHaveBeenCalled()
        await act(async () => fireEvent.click(screen.getByRole('link', { name: /Barça/ })))
        await wait(1)
        expect(api.markRead).not.toHaveBeenCalled()
    })
})

describe('reports', () => {
    it('asks first, and reports once', async () => {
        await open()
        await joined()
        confirm.mockReturnValue(false)
        await press('Report message by Ana')
        expect(confirm).toHaveBeenCalledWith('Report this message to the moderators?')
        expect(asked.at(-1)).toMatchObject({ action: 'Report' })
        expect(asked.at(-1).danger).toBeFalsy()
        expect(api.reportMessage).not.toHaveBeenCalled()
        confirm.mockReturnValue(true)
        await press('Report message by Ana')
        await press('Reported message by Ana')
        expect(api.reportMessage.mock.calls).toEqual([[10]])
    })

    it('a message hidden by reports goes at once for a fan, without a question to the server', async () => {
        role.fetch.mockResolvedValue({ role: 'user', can_moderate: false, community: true })
        await open()
        await joined()
        const calls = api.fetchMessages.mock.calls.length
        await live({ messages: [], removed: [10], reactions: {} })
        expect([shown(), api.fetchMessages.mock.calls.length]).toEqual([[], calls])
    })

    it('stays for its author, who isn’t told; deleted in another tab, it goes', async () => {
        role.fetch.mockResolvedValue({ role: 'user', can_moderate: false, community: true })
        messages[1] = [message(10, 'Me', 'Mine', { is_mine: true }), message(11, 'Me', 'Also mine', { is_mine: true }), message(12, 'Ana', 'Hi')]
        await open()
        await joined()
        const before = row10()
        messages[1].splice(1, 1)
        await live({ messages: [], removed: [10, 11, 12], reactions: {} })
        await wait(1)
        expect(shown()).toEqual([10])
        expect(row10()).toBe(before)
        await live({ messages: [message(13, 'Ana', 'More')], removed: [], reactions: {} })
        expect(shown()).toEqual([10, 13])
    })
    const row10 = () => document.querySelector('[data-id="10"]').textContent

    it('stays for a moderator, marked, also far up; and the check once a minute doesn’t load for it again and again', async () => {
        messages[1] = Array.from({ length: 70 }, (_, i) => message(i + 1, 'Ana', `Text ${i + 1}`))
        await open()
        await joined()
        await press('Older messages')
        expect(shown()).toHaveLength(70)
        messages[1] = messages[1].filter((m) => m.id !== 15).map((m) => (m.id === 5 || m.id === 70 ? { ...m, hidden_reports: 3 } : m))
        await live({ messages: [], removed: [5, 15, 70], reactions: {} })
        await wait(1)
        expect(shown()).toHaveLength(69)
        expect(screen.getAllByText(/Hidden \(3 reports\)/).map((el) => Number(el.closest('[data-id]').dataset.id))).toEqual([5, 70])
        const rooms = api.fetchRooms.getMockImplementation()
        api.fetchRooms.mockImplementation(async () => ({ rooms: (await rooms()).rooms.map((r) => (r.id === 1 ? { ...r, last_message_id: 69 } : r)) }))
        const calls = api.fetchMessages.mock.calls.length
        await wait(120_000)
        expect(api.fetchMessages).toHaveBeenCalledTimes(calls)
    })
})

describe('moderating', () => {
    const inHours = (n) => new Date(Date.now() + n * 3600_000).toISOString()
    const tools = () => screen.queryAllByRole('button', { name: /^Moderate/ }).map((b) => b.getAttribute('aria-label'))
    const as = (role_, can_moderate) => role.fetch.mockResolvedValue({ role: role_, can_moderate, community: true })

    it('a fan has no tools', async () => {
        as('user', false)
        await open()
        await joined()
        expect(tools()).toEqual([])
    })

    it('a moderator removes someone else’s message after asking; there is nothing on my own', async () => {
        as('moderator', true)
        messages[1].push(message(11, 'Me', 'Mine', { is_mine: true }))
        await open()
        await joined()
        expect(tools()).toEqual(['Moderate the General room', 'Moderate message by Ana'])
        await press('Moderate message by Ana')
        confirm.mockReturnValue(false)
        await press('Remove message by Ana')
        expect([confirm.mock.calls, api.removeMessage.mock.calls]).toEqual([[['Remove this message for everyone? This can’t be undone.']], []])
        expect(asked.at(-1)).toMatchObject({ action: 'Remove', danger: true })
        confirm.mockReturnValue(true)
        api.removeMessage.mockRejectedValueOnce(refused(503, 'Not now.'))
        await press('Remove message by Ana')
        expect([shown(), screen.getByRole('alert').textContent]).toEqual([[10, 11], 'Not now.'])
        await press('Remove message by Ana')
        expect([shown(), api.removeMessage.mock.calls]).toEqual([[11], [[10], [10]]])
        expect(api.deleteMessage).not.toHaveBeenCalled()
    })

    it('mutes from a message and ends it again; the author’s other messages follow', async () => {
        messages[1] = [message(10, 'Ana', 'Rude'), message(11, 'Ana', 'Again')]
        await open()
        await joined()
        for (const b of screen.getAllByRole('button', { name: 'Moderate message by Ana' })) await press(b)
        const mute = { id: 4, muted_until: inHours(1) }
        api.muteMessageAuthor.mockImplementation(async () => {
            messages[1].forEach((m) => (m.author_mute = mute))
            return mute
        })
        await press(screen.getAllByRole('button', { name: 'Mute Ana' })[0])
        await press('1 hour')
        expect(confirm).toHaveBeenLastCalledWith('Mute Ana for 1 hour? They can’t write messages or comments until then.')
        expect(api.muteMessageAuthor.mock.calls).toEqual([[10, 1]])
        expect(screen.getAllByRole('button', { name: 'Unmute Ana' })).toHaveLength(2)
        endMute.mockImplementation(async () => messages[1].forEach((m) => (m.author_mute = null)))
        await press(screen.getAllByRole('button', { name: 'Unmute Ana' })[1])
        expect([endMute.mock.calls, screen.getAllByRole('button', { name: 'Mute Ana' }).length]).toEqual([[[4]], 2])
    })

    it('a muted person can’t write as soon as the notice arrives, and can again after the next one', async () => {
        as('user', false)
        const rooms = <Routes><Route path="/community/:roomId?" element={<CommunityGuard><Community /></CommunityGuard>} /></Routes>
        const page = (status, items) => (
            <MemoryRouter initialEntries={['/community']}>
                <NotificationsContextObject.Provider value={{ status, items }}>{rooms}</NotificationsContextObject.Provider>
            </MemoryRouter>
        )
        const { rerender } = render(page('loading', []))
        await wait(1)
        await wait(1)
        await joined()
        const old = [{ id: 3, kind: 'result' }, { id: 2, kind: 'account' }]
        const loads = api.fetchMessages.mock.calls.length
        const notices = async (...items) => {
            rerender(page('ready', items))
            await wait(1)
        }
        await notices(...old)
        await notices({ id: 4, kind: 'result' }, ...old)
        expect([box().readOnly, api.fetchMessages.mock.calls.length]).toEqual([false, loads]) // what was there says nothing new
        muted = inHours(24)
        await notices({ id: 5, kind: 'account' }, ...old)
        expect(box().readOnly).toBe(true)
        muted = null
        await notices({ id: 6, kind: 'account' }, { id: 5, kind: 'account' }, ...old)
        expect([box().readOnly, api.fetchMessages.mock.calls.length]).toEqual([false, loads + 2])
    })

    it('the first notice someone ever gets counts too', async () => {
        as('user', false)
        const page = (items) => (
            <MemoryRouter initialEntries={['/community']}>
                <NotificationsContextObject.Provider value={{ status: 'ready', items }}>
                    <Routes><Route path="/community/:roomId?" element={<CommunityGuard><Community /></CommunityGuard>} /></Routes>
                </NotificationsContextObject.Provider>
            </MemoryRouter>
        )
        const { rerender } = render(page([]))
        await wait(1)
        await wait(1)
        muted = inHours(1)
        rerender(page([{ id: 1, kind: 'account' }]))
        await wait(1)
        expect(box().readOnly).toBe(true)
    })

    const kept = async () => {
        await live({ messages: [], removed: [], restored: [10], reactions: {} })
        await wait(1100)
    }

    it('a message a moderator kept comes back for everyone, with what is mine', async () => {
        as('user', false)
        messages[1] = [message(9, 'Ben', 'Before'), message(10, 'Ana', 'Fine', { reactions: { wow: 1 }, my_reactions: ['wow'] }), message(11, 'Ben', 'After')]
        const all = messages[1]
        await open()
        await joined()
        messages[1] = all.filter((m) => m.id !== 10)
        await live({ messages: [], removed: [10], reactions: {} })
        expect(shown()).toEqual([9, 11])
        messages[1] = all
        await kept()
        expect(shown()).toEqual([9, 10, 11])
        expect(screen.getByRole('button', { name: 'Wow: 1' }).getAttribute('aria-pressed')).toBe('true')
        await live({ messages: [message(12, 'Ben', 'More')], removed: [], reactions: {} })
        expect(shown()).toEqual([9, 10, 11, 12])
    })

    it('for moderators it loses its mark', async () => {
        messages[1] = [message(10, 'Ana', 'Fine', { hidden_reports: 3 })]
        await open()
        await joined()
        expect(screen.getByText('Hidden (3 reports)')).toBeTruthy()
        messages[1] = [message(10, 'Ana', 'Fine')]
        await kept()
        expect([shown(), screen.queryByText(/Hidden/)]).toEqual([[10], null])
    })

    it('if that news never came, the next load brings it back; a load from before its removal doesn’t', async () => {
        as('user', false)
        await open()
        await joined()
        let answer
        const works = api.fetchMessages.getMockImplementation()
        api.fetchMessages.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
        await live({}, 'moved')
        await wait(1100)
        await live({ messages: [], removed: [10], reactions: {} })
        await act(async () => answer({ room: general, messages: messages[1], more: false, muted_until: null }))
        expect(shown()).toEqual([])
        api.fetchMessages.mockImplementation(works)
        await live({}, 'moved')
        await wait(1100)
        await live({ messages: [message(12, 'Ben', 'More')], removed: [], reactions: {} })
        expect(shown()).toEqual([10, 12])
    })

    it('a moderator makes a room read-only and opens it again, but can’t close it', async () => {
        as('moderator', true)
        api.setRoomState.mockImplementation(async (_, state) => (barca.state = state))
        await open('/community/2')
        await press('Moderate the Barça room')
        expect(screen.queryByRole('button', { name: 'Close room' })).toBeNull()
        confirm.mockReturnValue(false)
        await press('Make read-only')
        expect(asked.at(-1)).toMatchObject({ action: 'Make read-only', danger: true })
        expect(api.setRoomState).not.toHaveBeenCalled()
        confirm.mockReturnValue(true)
        await press('Make read-only')
        expect([box(), screen.getByText(/read-only right now/) != null, screen.getByText(/joined · read-only/) != null]).toEqual([null, true, true])
        await press('Open again')
        expect([box() != null, api.setRoomState.mock.calls]).toEqual([true, [[2, 'read_only'], [2, 'open']]])
    })

    it('an admin closes a room, and opens it again', async () => {
        api.setRoomState.mockImplementation(async (_, state) => (barca.state = state))
        await open('/community/2')
        await press('Moderate the Barça room')
        await press('Close room')
        expect([screen.getByText('This room is closed') != null, box(), tools()]).toEqual([true, null, []])
        await press('Open again')
        expect([box() != null, api.setRoomState.mock.calls]).toEqual([true, [[2, 'closed'], [2, 'open']]])
    })

    it('a moderator can’t open a closed room', async () => {
        as('moderator', true)
        barca.state = 'closed'
        await open('/community/2')
        expect([screen.getByText('This room is closed') != null, screen.queryByRole('button', { name: 'Open again' })]).toEqual([true, null])
    })

    it('says why a room couldn’t be changed', async () => {
        api.setRoomState.mockRejectedValue(refused(409, 'Someone else changed this room at the same moment. Look at it again.'))
        await open('/community/2')
        await press('Moderate the Barça room')
        await press('Make read-only')
        expect(screen.getByRole('alert').textContent).toBe('Someone else changed this room at the same moment. Look at it again.')
    })

    it('everyone else in the room sees its new state at once', async () => {
        as('user', false)
        await open('/community/2')
        await joined()
        barca.state = 'read_only'
        await live({}, 'moved')
        await wait(2000)
        expect([box(), screen.getByText(/read-only right now/) != null, channels.length]).toEqual([null, true, 1])
    })
})

describe('fan cards', () => {
    beforeEach(() => {
        window.HTMLDialogElement.prototype.showModal = function showModal() {
            this.open = true
        }
    })
    afterEach(() => delete window.HTMLDialogElement.prototype.showModal)

    it.each(['Ana', 'Ana’s fan card'])('opens from "%s", without the room’s colours, and stays if the message goes', async (name) => {
        card.fetch.mockResolvedValue({ is_you: false, name: 'Ana', avatar_url: null, club_id: null })
        await open('/community/2')
        expect(card.fetch).not.toHaveBeenCalled()
        await live({ messages: [message(40, 'Ana', 'Hello')], removed: [], reactions: {} })
        await press(name)
        expect(card.fetch.mock.calls[0][0]).toBe(40)
        const dialog = screen.getByRole('dialog', { name: 'Ana' })
        expect(dialog.closest('[data-club-theme]')).toBeNull()
        await live({ messages: [], removed: [40], reactions: {} })
        await wait(1)
        expect([shown(), screen.getByRole('dialog')]).toEqual([[], dialog])
    })

    it('after a moderator hid the profile, the messages have the neutral name', async () => {
        card.fetch.mockResolvedValue({ is_you: false, name: 'Ana', avatar_url: null, club_id: null, moderation: { public_id: 'p', hidden: false } })
        await open()
        await joined()
        await press('Ana')
        messages[1] = [message(10, 'Fan 1111', 'Hello all')]
        await press('Hide Ana’s profile')
        await wait(1)
        expect(document.querySelector('[data-id="10"]').textContent).toContain('Fan 1111')
    })
})

it('the search box says what it is for', async () => {
    await open()
    expect(screen.getByRole('searchbox', { name: 'Find a club' }).placeholder).toBe('Search all clubs')
})

describe('requesting a community', () => {
    const asked = (id, name) => ({ id, name, created_at: '2026-12-26T11:00:00Z' })
    const area = () => screen.getByRole('region', { name: 'Request a community' })
    const status = () => within(area()).getByRole('status').textContent
    const field = () => screen.queryByRole('textbox', { name: 'Name of the club' })
    const opener = () => screen.getByRole('button', { name: 'Request a community' })
    const request = async (name) => {
        fireEvent.change(field(), { target: { value: name } })
        await press('Send request')
    }
    const search = async (text) => {
        fireEvent.change(screen.getByRole('searchbox'), { target: { value: text } })
        await wait(400)
    }
    const serve = (...requests) => {
        const rooms = [general, barca, bayern]
        api.fetchRooms.mockImplementation(async () => ({ rooms, requests }))
    }

    it('is at the end of the list; sends the name, and shows the request', async () => {
        await open()
        const parts = [...area().parentElement.children]
        expect(parts.at(-1)).toBe(area())
        expect(opener().getAttribute('aria-expanded')).toBe('false')
        await press(opener())
        expect(document.activeElement).toBe(field())
        expect(field().getAttribute('maxlength')).toBe('60')
        api.requestRoom.mockImplementation(async (name) => {
            serve(asked(5, name))
            return { request: asked(5, name), rooms: [] }
        })
        await request('  মোহামেডান এসসি ')
        expect(api.requestRoom).toHaveBeenCalledExactlyOnceWith('মোহামেডান এসসি')
        expect(status()).toBe('You asked for মোহামেডান এসসি. You’ll get a notice when an admin has decided.')
        expect(field()).toBeNull()
        expect(document.activeElement).toBe(opener())
        const mine = within(screen.getByRole('list', { name: 'Your requests' })).getAllByRole('listitem')
        expect(mine.map((li) => li.textContent)).toEqual(['মোহামেডান এসসিWaiting for an adminTake back'])
        expect(within(mine[0]).getByText('মোহামেডান এসসি').lang).toBe('bn')
        await press(opener())
        expect([field().value, status()]).toEqual(['', ''])
    })

    it('takes a request back, and says why if it can’t', async () => {
        serve(asked(5, 'Dhaka XI'), asked(4, 'Mohammedan SC'))
        await open()
        api.takeRequestBack.mockRejectedValueOnce(refused(404, 'That request is no longer there.'))
        await press('Take back your request for Dhaka XI')
        expect(within(area()).getByRole('alert').textContent).toBe('That request is no longer there.')
        api.takeRequestBack.mockImplementation(async () => serve(asked(4, 'Mohammedan SC')))
        await press('Take back your request for Dhaka XI')
        expect(api.takeRequestBack).toHaveBeenLastCalledWith(5)
        expect(status()).toBe('Your request for Dhaka XI is taken back.')
        expect(within(area()).getAllByRole('listitem')).toHaveLength(1)
        expect(document.activeElement).toBe(area())
        expect(api.takeRequestBack).toHaveBeenCalledTimes(2)
    })

    describe('when an admin decides', () => {
        const notice = (id, kind = 'account') => ({ id, kind, title: 'x', body: 'y' })
        const show = (status, items) => (
            <NotificationsContextObject.Provider value={{ status, items }}>
                <MemoryRouter initialEntries={['/community']}>
                    <Routes>
                        <Route path="/community/:roomId?" element={<Community />} />
                    </Routes>
                </MemoryRouter>
            </NotificationsContextObject.Provider>
        )
        const start = async (status, items) => {
            const { rerender } = render(show(status, items))
            await wait(1)
            await wait(1)
            return async (...next) => {
                rerender(show(...next))
                await wait(1)
            }
        }
        const times = () => api.fetchRooms.mock.calls.length

        it('updates the requests and the rooms as soon as the notice is there', async () => {
            serve(asked(5, 'Dhaka XI'), asked(4, 'Mohammedan SC'))
            const next = await start('ready', [notice(8)])
            expect(times()).toBe(1)
            const dhaka = room(9, { name: 'Dhaka XI', members: 1 })
            api.fetchRooms.mockResolvedValue({ rooms: [general, barca, bayern, dhaka], requests: [asked(4, 'Mohammedan SC')] })
            await next('ready', [notice(9), notice(8)])
            expect(times()).toBe(2)
            expect(screen.queryByRole('button', { name: 'Take back your request for Dhaka XI' })).toBeNull()
            expect(screen.getByRole('button', { name: 'Take back your request for Mohammedan SC' })).toBeTruthy()
            expect(screen.getByRole('button', { name: 'Join Dhaka XI' })).toBeTruthy()
            await next('ready', [notice(8)]) // one deleted: nothing new
            expect(times()).toBe(2)
        })

        it('not for the notices that were there, nor for other notifications', async () => {
            serve(asked(5, 'Dhaka XI'))
            const next = await start('loading', [])
            await next('ready', [notice(8)])
            await next('ready', [notice(9, 'goal'), notice(8)])
            expect(times()).toBe(1)
        })

        it('shows the room they joined by its invitation, on top of this page', async () => {
            const invite = (id, answer) => ({ ...notice(id, 'community_invite'), data: { club_id: 5, ...(answer && { answer }) } })
            const next = await start('loading', [])
            await next('ready', [invite(8, 'join'), invite(9)]) // joined earlier
            await next('ready', [invite(8, 'join'), invite(9, 'not_now')])
            expect(times()).toBe(1)
            await next('ready', [invite(8, 'join'), invite(9, 'join')])
            expect(times()).toBe(2)
        })

        it('not without an open request', async () => {
            const next = await start('ready', [])
            await next('ready', [notice(8)])
            expect(times()).toBe(1)
        })

        it('no longer says that a decided request waits for an admin', async () => {
            const next = await start('ready', [])
            await press(opener())
            api.requestRoom.mockImplementation(async (name) => {
                serve(asked(5, name))
                return { request: asked(5, name), rooms: [] }
            })
            await request('Dhaka XI')
            expect(status()).toContain('You asked for Dhaka XI')
            serve()
            await next('ready', [notice(8)])
            expect(status()).toBe('')
        })

        it('says that a request was sent even if the list can’t be loaded', async () => {
            await start('ready', [])
            await press(opener())
            api.requestRoom.mockResolvedValue({ request: asked(5, 'Dhaka XI'), rooms: [] })
            api.fetchRooms.mockRejectedValue(refused(503, 'Later'))
            await request('Dhaka XI')
            expect(status()).toContain('You asked for Dhaka XI')
        })
    })

    it('is there when a search finds no club, with the name filled in, and not when it finds one', async () => {
        await open()
        api.searchRooms.mockResolvedValue({ rooms: [bayern] })
        await search('bay')
        expect(screen.queryByRole('region', { name: 'Request a community' })).toBeNull()
        api.searchRooms.mockResolvedValue({ rooms: [] })
        await search('Dhaka XI')
        await press(opener())
        expect(field().value).toBe('Dhaka XI')
        await search('Dhaka X')
        await press(opener())
        expect(field().value).toBe('Dhaka X')
    })

    it('offers the room if the club has one, and joining it closes the form', async () => {
        await open()
        await press(opener())
        api.requestRoom.mockResolvedValue({ request: null, rooms: [room(null, { club_id: 5, members: 0, online: 0 })] })
        await request('Bayern')
        expect(status()).toBe('No need to ask: this club has a room already.')
        const found = within(screen.getByRole('region', { name: 'Its room' }))
        expect(found.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Bayern0 online· no members yet', 'Join Bayern'])
        fireEvent.change(field(), { target: { value: 'Bayer' } }) // another name: the offer goes
        expect(screen.queryByRole('region', { name: 'Its room' })).toBeNull()
        await request('Bayern')
        api.openClubRoom.mockResolvedValue({ id: 3 })
        await press(within(screen.getByRole('region', { name: 'Its room' })).getByRole('button', { name: 'Join Bayern' }))
        expect(api.joinRoom).toHaveBeenCalledWith(3)
        expect(screen.getByRole('heading', { name: 'Bayern', level: 2 })).toBeTruthy()
        expect(field()).toBeNull()
        expect(api.requestRoom).toHaveBeenCalledTimes(2)
    })

    it.each([
        ['a muted person', 403, 'A moderator has paused your commenting. You can post again in about 3 hours.'],
        ['the daily limit', 429, 'You can ask for 3 clubs a day. Try again tomorrow.'],
        ['a second time', 409, 'You have already asked for this club.'],
    ])('shows why it was refused, and keeps the name: %s', async (_, code, detail) => {
        await open()
        await press(opener())
        api.requestRoom.mockRejectedValue(refused(code, detail))
        await request('Dhaka XI')
        const alert = within(area()).getByRole('alert')
        expect(alert.textContent).toBe(detail)
        expect(field().value).toBe('Dhaka XI')
        expect(field().getAttribute('aria-invalid')).toBe('true')
        expect(field().getAttribute('aria-describedby').split(' ')).toContain(alert.id)
        fireEvent.change(field(), { target: { value: 'Dhaka' } })
        expect(within(area()).queryByRole('alert')).toBeNull()
    })

    it('doesn’t send an empty name, or the same one twice at once; Cancel closes it', async () => {
        await open()
        await press(opener())
        await request('   ')
        expect(within(area()).getByRole('alert').textContent).toBe('Write the club’s name first.')
        expect(api.requestRoom).not.toHaveBeenCalled()
        let answer
        api.requestRoom.mockReturnValue(new Promise((resolve) => (answer = resolve)))
        await request('Dhaka XI')
        await press('Sending…')
        expect(api.requestRoom).toHaveBeenCalledTimes(1)
        await act(async () => answer({ request: null, rooms: [] }))
        await press('Cancel')
        expect(field()).toBeNull()
        expect(document.activeElement).toBe(opener())
    })

    it('a club that was asked for has its initials, the others their crest or an icon', async () => {
        const [dhaka, bangla] = [room(4, { name: 'Dhaka Xi United' }), room(5, { name: 'বসুন্ধরা কিংস' })]
        api.fetchRooms.mockResolvedValue({ rooms: [general, barca, dhaka, bangla] }) // no requests: an older backend
        api.fetchMessages.mockResolvedValue({ room: bangla, messages: [], more: false, muted_until: null })
        await open('/community/5')
        const logos = [...document.querySelectorAll('li [aria-hidden="true"].size-10')].map((el) => el.querySelector('img')?.src ?? (el.textContent || 'icon'))
        expect(logos).toEqual(['icon', CLUBS[0].logo_url, 'DX', 'বক'])
        const title = screen.getByRole('heading', { name: 'বসুন্ধরা কিংস', level: 2 })
        expect(title.lang).toBe('bn')
        expect(title.closest('header').textContent).toContain('বক')
        expect(screen.queryByRole('list', { name: 'Your requests' })).toBeNull()
    })
})

describe('"is typing"', () => {
    const line = () => box().closest('footer').querySelector('[role="status"]').textContent
    const typing = (names) => live({ messages: [], removed: [], reactions: {}, typing: names })
    beforeEach(async () => {
        await open()
        await joined()
    })

    it('one name, two names, then how many; not myself', async () => {
        expect(line()).toBe('')
        await typing({ 'my-key': 'Me' })
        expect(line()).toBe('')
        await typing({ a: 'Hrithik' })
        expect(line()).toBe('Hrithik is typing…')
        await typing({ b: 'Hrithik' }) // someone else with the same name
        expect(line()).toBe('Hrithik and Hrithik are typing…')
        await typing({ c: 'Ana', 'my-key': 'Me' })
        expect(line()).toBe('3 people are typing…')
    })

    it('goes when their message arrives', async () => {
        await typing({ a: 'Ana', b: 'Ben' })
        await live({ messages: [message(11, 'Ana', 'Here')], removed: [], reactions: {}, typing: { a: null } })
        expect([shown(), line()]).toEqual([[10, 11], 'Ben is typing…'])
    })

    it('goes six seconds after they last typed', async () => {
        await typing({ a: 'Ana' })
        await wait(5000)
        await typing({ a: 'Ana' })
        await wait(5900)
        expect(line()).toBe('Ana is typing…')
        await wait(200)
        expect(line()).toBe('')
    })

    it('the names have their language', async () => {
        await typing({ a: 'হৃত্বিক' })
        expect(within(box().closest('footer')).getByText('হৃত্বিক').lang).toBe('bn')
    })

    it('is sent while I type, at most every 3 seconds, and at once after a message', async () => {
        api.postMessage.mockResolvedValue(message(12, 'Me', 'Hi', { is_mine: true }))
        type('   ')
        expect(api.sendTyping).not.toHaveBeenCalled()
        type('H')
        type('Hi')
        await wait(2900)
        type('Hi ')
        expect(api.sendTyping.mock.calls).toEqual([[1]])
        await wait(200)
        type('Hi all')
        expect(api.sendTyping).toHaveBeenCalledTimes(2)
        await wait(10_000) // I stopped
        expect(api.sendTyping).toHaveBeenCalledTimes(2)
        await send('Hi')
        expect(api.sendTyping).toHaveBeenCalledTimes(3)
        type('And')
        expect(api.sendTyping).toHaveBeenCalledTimes(4)
    })

    it('nobody notices if that fails', async () => {
        api.sendTyping.mockRejectedValue(refused(503, 'Not now.'))
        type('Hi')
        await wait(1)
        expect(screen.queryByRole('alert')).toBeNull()
    })
})

it.each([['the server says so', { typing: false }], ['an older backend', { typing: undefined }]])('typing isn’t sent when %s', async (_, extra) => {
    Object.assign(general, extra)
    await open()
    type('Hi')
    await wait(1)
    expect(api.sendTyping).not.toHaveBeenCalled()
})

describe('mentions', () => {
    /** As a browser does it: the text, with the caret at its end or at `caret`. */
    const write = (text, caret = text.length) => fireEvent.change(box(), { target: { value: text, selectionStart: caret, selectionEnd: caret } })
    const key = (name, more) => fireEvent.keyDown(box(), { key: name, ...more })
    const list = () => screen.queryByRole('listbox', { name: 'People to mention' })
    const options = () => (list() ? within(list()).getAllByRole('option').map((o) => o.querySelector('.break-words').textContent) : null)
    const chosen = () => within(list()).getAllByRole('option').findIndex((o) => o.getAttribute('aria-selected') === 'true')
    const pick = (i) => act(async () => fireEvent.click(within(list()).getAllByRole('option')[i]))
    const start = async (text = 'Hi @') => {
        await open()
        await joined()
        write(text)
        await wait(1)
    }

    it('"@" opens the list, asked for once, and typing narrows it down', async () => {
        await start()
        expect(options()).toEqual(['Hrithik', 'Hrithik', 'Ana Díaz', 'হৃত্বিক দেব'])
        expect([box().getAttribute('aria-controls'), box().getAttribute('aria-activedescendant')]).toEqual([list().id, `${list().id}-0`])
        expect(within(list()).getByAltText('FC Barcelona')).toBeTruthy()
        expect(within(list()).getByText('হৃত্বিক দেব').lang).toBe('bn')
        for (const [text, names] of [['Hi @d', ['Ana Díaz']], ['Hi @diaz', ['Ana Díaz']], ['Hi @ana d', ['Ana Díaz']], ['Hi @দেব', ['হৃত্বিক দেব']], ['Hi @nobody', null], ['Hi @', ['Hrithik', 'Hrithik', 'Ana Díaz', 'হৃত্বিক দেব']], ['Hi', null]]) {
            write(text)
            expect([text, options()]).toEqual([text, names])
        }
        expect(api.fetchPeople.mock.calls).toEqual([[1]])
    })

    it('not for an email address, nor in the middle of a word', async () => {
        await start('me@h')
        expect([list(), api.fetchPeople.mock.calls.length]).toEqual([null, 0])
    })

    it('the keyboard: up and down, Enter takes, Escape closes; then Enter sends', async () => {
        api.postMessage.mockResolvedValue(message(12, 'Me', 'Hi', { is_mine: true }))
        await start()
        key('ArrowDown')
        key('ArrowDown')
        expect(chosen()).toBe(2)
        key('ArrowUp')
        key('ArrowUp')
        key('ArrowUp')
        expect(chosen()).toBe(3)
        key('ArrowDown')
        key('Enter')
        expect([box().value, list(), box().selectionStart]).toEqual(['Hi @Hrithik ', null, 12])
        expect(api.postMessage).not.toHaveBeenCalled()
        write('Hi @Hrithik @')
        key('Escape')
        expect(list()).toBeNull()
        write('Hi @Hrithik @a')
        expect(list()).toBeNull() // still closed for this one
        await act(async () => key('Enter'))
        expect(api.postMessage.mock.calls).toEqual([[1, 'Hi \uFFFC @a', ['k1']]])
        expect(box().value).toBe('')
    })

    it('while a word is being composed Enter doesn’t choose', async () => {
        await start()
        key('Enter', { isComposing: true })
        expect([box().value, Boolean(list())]).toEqual(['Hi @', true])
    })

    it('two people with the same name: the one that was chosen, in the order of the text', async () => {
        api.postMessage.mockResolvedValue(message(12, 'Me', 'Hi', { is_mine: true }))
        await start('@')
        await pick(1)
        expect(box().value).toBe('@Hrithik ')
        write('@@Hrithik ', 1) // another one before it
        await pick(0)
        expect(box().value).toBe('@Hrithik @Hrithik ')
        await press('Send')
        expect(api.postMessage.mock.calls).toEqual([[1, '\uFFFC \uFFFC', ['k1', 'k2']]])
        await act(async () => write('@Hrithik'))
        await press('Send')
        expect(api.postMessage.mock.calls[1]).toEqual([1, '@Hrithik', []]) // only typed: nobody
    })

    it('at most three', async () => {
        await start('@')
        await pick(0)
        for (const i of [1, 2]) {
            write(`${box().value}@`)
            await pick(i)
        }
        write(`${box().value}@`)
        expect(list()).toBeNull()
        expect(screen.getAllByText('You can mention 3 people in a message.')).toHaveLength(2) // one for screen readers
        write(`${box().value}h`)
        expect(screen.queryByText('You can mention 3 people in a message.')).toBeNull()
    })

    it.each([
        ['nobody has written here', () => api.fetchPeople.mockResolvedValue({ people: [] }), 'Nobody else has written here in the last 30 days.'],
        ['the names can’t be loaded', () => api.fetchPeople.mockRejectedValue(refused(503, 'Not now.')), 'Couldn’t load the names. Type @ again to retry.'],
    ])('says so if %s', async (_, given, text) => {
        given()
        await start()
        expect(screen.getAllByText(text)).toHaveLength(2)
        write('Hi')
        expect(screen.queryByText(text)).toBeNull()
        write('Hi @')
        await wait(1)
        expect(api.fetchPeople).toHaveBeenCalledTimes(text.startsWith('Nobody') ? 1 : 2)
    })

    it('if the message is refused, the text and its people stay', async () => {
        api.postMessage.mockRejectedValue(refused(409, 'Someone in your message can’t be mentioned here any more. Take the name out and try again.'))
        await start('@')
        await pick(2)
        await press('Send')
        expect(within(box().closest('form')).getByRole('alert').textContent).toMatch(/^Someone in your message/)
        await press('Send')
        expect([box().value, api.postMessage.mock.calls.map((c) => c.slice(1))]).toEqual(['@Ana Díaz ', [['\uFFFC', ['k3']], ['\uFFFC', ['k3']]]])
    })

    it.each([['the server says so', { mentions: false }], ['an older backend', { mentions: undefined }]])('there is no list when %s', async (_, extra) => {
        Object.assign(general, extra)
        await start()
        expect([list(), api.fetchPeople.mock.calls.length, box().hasAttribute('aria-autocomplete')]).toEqual([null, 0, false])
    })

    it('in a message the names stand out, and open the fan card of that person', async () => {
        card.fetch.mockResolvedValue({ is_you: false, name: 'Ben B', avatar_url: null, club_id: null })
        window.HTMLDialogElement.prototype.showModal = function () {
            this.open = true
        }
        messages[1] = [message(10, 'Ana', '👋 @Ben and @Ben, @deleted account', { mentions: [{ n: 1, start: 3, end: 7 }, { n: 2, start: 12, end: 16 }] })]
        await open()
        const text = document.querySelector('[data-id="10"] .whitespace-pre-line')
        expect(text.textContent).toBe('👋 @Ben and @Ben, @deleted account')
        const names = within(text).getAllByRole('button')
        expect(names.map((b) => b.textContent)).toEqual(['@Ben', '@Ben'])
        await press(names[1])
        expect(card.fetch.mock.calls.map((c) => c.slice(0, 2))).toEqual([[10, 2]])
        expect(within(screen.getByRole('dialog')).getByRole('heading', { name: 'Ben B' })).toBeTruthy()
    })
})

describe('match rooms', () => {
    const club = (id, name, club_colors) => ({ id, name, short_name: name, logo_url: `https://crests.test/${id}.png`, club_colors })
    const in_ = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString()
    const matchRoom = (id, extra) =>
        room(id, {
            kind: 'match', name: 'Barça vs Real Madrid', channel: `room:m${id}`, members: null, online: 12, kickoff: in_(60), ended_at: null, end_reason: null, deleted_at: null, unread: 0,
            match: { home: club(81, 'Barça', 'Red / Blue'), away: club(86, 'Real Madrid', 'White / Purple'), competition: 'Champions League' }, ...extra,
        })
    const over = (end_reason) => ({ state: 'read_only', kickoff: in_(-120), ended_at: in_(-1), end_reason, deleted_at: in_(24 * 60 - 1) })
    const app = (id, room_id) => message(id, 'FIFA-IQ', 'There is a chat room for Barça vs Real Madrid', { app: { room_id } })
    let matches

    beforeEach(() => {
        matches = [matchRoom(50)]
        messages[50] = [message(70, 'Ana', 'Vamos')]
        messages[51] = []
        const { fetchRooms, fetchMessages } = { fetchRooms: api.fetchRooms.getMockImplementation(), fetchMessages: api.fetchMessages.getMockImplementation() }
        api.fetchRooms.mockImplementation(async () => ({ rooms: [...(await fetchRooms()).rooms, ...matches.map((r) => ({ ...r, last_message_id: messages[r.id].at(-1)?.id ?? null }))] }))
        api.fetchMessages.mockImplementation(async (id, before) => {
            const found = matches.find((r) => r.id === id)
            return found ? { room: { ...found }, messages: messages[id].toReversed(), more: false, muted_until: null } : fetchMessages(id, before)
        })
    })
    const group = () => screen.queryByRole('region', { name: 'Match rooms' })
    const header = () => document.querySelector('section > header')

    it('have their own group with both logos, and the kick-off or "Live"; they aren’t one of the 3 rooms', async () => {
        matches = [matchRoom(51, { name: 'Later', ...over('finished') }), matchRoom(50, { kickoff: in_(1) })]
        await open()
        const names = () => within(group()).getAllByRole('listitem').map((li) => li.textContent)
        expect(names()[0]).toMatch(/^Barça vs Real Madrid.*Today, /)
        expect(names()[1]).toMatch(/^Later.*Full time · read-only$/)
        expect([...within(group()).getAllByRole('listitem')[0].querySelectorAll('img')].map((i) => i.src)).toEqual(['https://crests.test/81.png', 'https://crests.test/86.png'])
        expect(within(group()).queryByRole('button', { name: /Join/ })).toBeNull()
        expect(screen.getByText('1 of 3 club rooms')).toBeTruthy()
        await wait(120_000)
        expect(names()[0]).toMatch(/Live$/)
    })

    it('no group without one', async () => {
        matches = []
        await open()
        expect(group()).toBeNull()
    })

    it('everyone can write there, and nobody joins or leaves', async () => {
        await open('/community/50')
        await joined()
        expect(shown()).toEqual([70])
        expect(within(header()).getByText('Match room · Champions League')).toBeTruthy()
        expect(header().textContent).not.toContain('Live') // only "the match is on" is called that here
        expect(header().className).toContain('--room-light-header')
        expect(box()).toBeTruthy()
        expect(screen.queryByRole('button', { name: /^(Join|Leave) Barça vs/ })).toBeNull()
        expect(api.markRead.mock.calls).toEqual([[50, 70]])
    })

    it('a new kick-off time shows on an open page within a minute', async () => {
        await open('/community/50')
        await joined()
        expect(header().textContent).not.toContain('Live')
        matches = [matchRoom(50, { kickoff: in_(-1) })]
        await wait(61_000)
        expect(within(header()).getByText('Live')).toBeTruthy()
    })

    it('an empty one counts as opened too', async () => {
        matches = [matchRoom(51)]
        await open('/community/51')
        expect(api.markRead.mock.calls).toEqual([[51, 0]])
        await wait(130_000)
        expect(api.markRead).toHaveBeenCalledTimes(1)
    })

    it('unread messages count once the server says so', async () => {
        const Total = () => <output data-testid="total">{useUnread().unread}</output>
        matches = [matchRoom(50, { unread: 3 })]
        render(<Total />)
        await open()
        expect(screen.getByTestId('total').textContent).toBe('3')
        expect(within(group()).getByText(/3 unread messages/)).toBeTruthy()
    })

    it.each([
        ['finished', /^The match is over, so this room is read-only\. It will be deleted /],
        ['time', /^The match is over/],
        ['postponed', /^The match was postponed, .*it opens again\. It will be deleted /],
        ['cancelled', /^The match was cancelled/],
    ])('at the end (%s) it says why nobody can write, and when it goes', async (reason, text) => {
        await open('/community/50')
        await joined()
        matches = [matchRoom(50, over(reason))]
        await live({}, 'moved')
        await wait(2000)
        expect(screen.getAllByRole('status').some((el) => text.test(el.textContent))).toBe(true)
        expect(box()).toBeNull()
    })

    it('when the match is over, only admins still have something to do: close it', async () => {
        matches = [matchRoom(50, over('finished'))]
        await open('/community/50')
        await press('Moderate the Barça vs Real Madrid room')
        const tools = within(screen.getByRole('group', { name: 'Moderate the Barça vs Real Madrid room' }))
        expect(tools.getAllByRole('button').map((b) => b.textContent)).toEqual(['Close room'])
    })

    it('… and a moderator nothing', async () => {
        role.fetch.mockResolvedValue({ role: 'moderator', can_moderate: true, community: true })
        matches = [matchRoom(50, over('finished'))]
        await open('/community/50')
        expect(screen.queryByRole('button', { name: /^Moderate the/ })).toBeNull()
    })

    it.each([true, false])('24 hours later an open one leads to the list, which says why (wide: %s)', async (isWide) => {
        wide = isWide
        await open('/community/50')
        await joined()
        matches = []
        await wait(61_000)
        expect(screen.getByRole('heading', { name: 'Community' })).toBeTruthy()
        expect(screen.getAllByText('That room isn’t there any more. A match room is deleted 24 hours after its match.')).toHaveLength(1)
        expect(box()).toBeNull()
    })

    it('a link to a new one, which isn’t in the list yet, asks for the list once', async () => {
        const known = matches
        matches = []
        await open()
        const calls = api.fetchRooms.mock.calls.length
        messages[1] = [...messages[1], app(71, 50)]
        matches = known
        await wait(1)
        await joined()
        await act(async () => fireEvent.click(screen.getByRole('link', { name: 'Open the room' })))
        await wait(1)
        await wait(1)
        expect(shown()).toEqual([70])
        expect(within(group()).getByText('Barça vs Real Madrid')).toBeTruthy()
        expect(api.fetchRooms.mock.calls.length).toBe(calls + 1)
    })

    describe('a message by the app itself', () => {
        it('says who it is and leads to the room; nothing else can be done with it, not even by an admin', async () => {
            messages[1] = [app(71, 50)]
            await open()
            const row = document.querySelector('[data-id="71"]')
            expect(row.textContent).toMatch(/^FIFA-IQ.*There is a chat room for Barça vs Real MadridOpen the room$/)
            expect(within(row).getByRole('link').getAttribute('href')).toBe('/community/50')
            expect(within(row).queryAllByRole('button')).toEqual([])
        })

        it('comes live and is read out', async () => {
            await open()
            await joined()
            await live({ messages: [app(71, 50)] })
            expect(shown()).toEqual([10, 71])
            expect(screen.getByText('FIFA-IQ: There is a chat room for Barça vs Real Madrid')).toBeTruthy()
        })

        it('one without a room has no link', async () => {
            messages[1] = [app(71, null)]
            await open()
            expect(within(document.querySelector('[data-id="71"]')).queryByRole('link')).toBeNull()
        })
    })
})
