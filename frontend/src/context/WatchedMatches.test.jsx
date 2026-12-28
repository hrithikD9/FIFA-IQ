// @vitest-environment jsdom
import React, { useEffect } from 'react'
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WatchToggle from '../components/football/WatchToggle'
import { ToastProvider } from '../components/ToastContext'
import { addMyMatch, fetchMyMatches, removeMyMatch } from '../services/notificationsApi'
import { useWatchedMatches } from './useWatchedMatches'
import { WatchedMatchesProvider } from './WatchedMatchesContext'

vi.mock('../services/notificationsApi', () => ({ fetchMyMatches: vi.fn(), addMyMatch: vi.fn(), removeMyMatch: vi.fn() }))

const LATER = new Date(Date.now() + 3 * 3_600_000).toISOString()
const match = (id, extra = {}) => ({
    id,
    status: 'scheduled',
    utc_date: LATER,
    competition: { name: 'La Liga' },
    home_team: { id: 81, short_name: 'Barça' },
    away_team: { id: 86, short_name: 'Real Madrid' },
    ...extra,
})
const saved = (id) => ({ id, kickoff: LATER, home: 'Barça', away: 'Real Madrid', competition: 'La Liga' })
const error = (status, message = 'nope') => Object.assign(new Error(message), { status })

// The account on the server, with its limit.
let account
let data
const stored = () => JSON.parse(data['fi-watched:u1'] ?? '[]').map((e) => e.id)
const store = (...ids) => (data['fi-watched:u1'] = JSON.stringify(ids.map(saved)))

let watched
const Probe = () => {
    const value = useWatchedMatches()
    useEffect(() => {
        watched = value
    })
    return null
}
const tree = (...matches) => (
    <ToastProvider>
        <WatchedMatchesProvider userId="u1">
            <Probe />
            {matches.map((m) => (
                <WatchToggle key={m.id} match={m} />
            ))}
        </WatchedMatchesProvider>
    </ToastProvider>
)
const flush = () => act(async () => vi.advanceTimersByTimeAsync(0))
const open = async (...matches) => {
    const view = render(tree(...matches))
    await flush()
    return view
}
const buttons = () => screen.getAllByRole('button', { name: 'Notify me about this match' })
const pressed = () => buttons().map((b) => b.getAttribute('aria-pressed') === 'true')
const click = async (i = 0) => {
    await act(async () => buttons()[i].click())
    await flush()
}
const toasts = () => [...document.querySelectorAll('[data-toast] .font-bold')].map((el) => el.textContent)

beforeEach(() => {
    vi.useFakeTimers({ now: Date.now() })
    data = {}
    account = []
    Object.defineProperty(window, 'localStorage', { value: { getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = String(v)), removeItem: (k) => delete data[k] }, configurable: true })
    vi.resetAllMocks()
    fetchMyMatches.mockImplementation(async () => ({ matches: account.map(saved), limit: 20 }))
    addMyMatch.mockImplementation(async (id) => {
        if (!account.includes(id) && account.length >= 20) throw error(409)
        account = [...account.filter((x) => x !== id), id]
        return { match: saved(id) }
    })
    removeMyMatch.mockImplementation(async (id) => {
        account = account.filter((x) => x !== id)
        return null
    })
})

afterEach(() => vi.useRealTimers())

describe('Notify me', () => {
    it('is a toggle button that saves the match in the account', async () => {
        await open(match(1), match(2))
        expect(pressed()).toEqual([false, false])
        await click(0)
        expect(pressed()).toEqual([true, false])
        expect(account).toEqual([1])
        await click(0)
        expect(pressed()).toEqual([false, false])
        expect(account).toEqual([])
        expect(data).toEqual({}) // nothing in this browser
    })

    it('shows what was chosen on another device, also later', async () => {
        account = [1]
        await open(match(1), match(2))
        expect(pressed()).toEqual([true, false])
        account = [2]
        document.dispatchEvent(new Event('visibilitychange'))
        await flush()
        expect(pressed()).toEqual([false, true])
    })

    it('waits for the list before it can be pressed', async () => {
        let answer
        fetchMyMatches.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
        await open(match(1))
        expect(buttons()[0].disabled).toBe(true)
        await act(async () => answer({ matches: [saved(1)] }))
        expect(buttons()[0].disabled).toBe(false)
        expect(pressed()).toEqual([true])
    })

    it('changes at once, and back with a message if it wasn’t saved', async () => {
        let fail
        addMyMatch.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
        await open(match(1))
        await click()
        expect(pressed()).toEqual([true])
        await act(async () => fail(error(503, 'Notifications aren’t available right now.')))
        expect(pressed()).toEqual([false])
        expect(toasts()).toEqual(['Couldn’t change the alerts for this match'])

        await click()
        removeMyMatch.mockRejectedValueOnce(error(503))
        await click()
        expect(pressed()).toEqual([true])
    })

    it('sends quick clicks one after the other, and the last one counts', async () => {
        const steps = []
        const slow = (name, real) => async (id) => {
            steps.push(`${name} starts`)
            await new Promise((resolve) => setTimeout(resolve, 100))
            steps.push(`${name} ends`)
            return real(id)
        }
        addMyMatch.mockImplementation(slow('add', addMyMatch.getMockImplementation()))
        removeMyMatch.mockImplementation(slow('remove', removeMyMatch.getMockImplementation()))
        await open(match(1))
        await act(async () => buttons()[0].click())
        await act(async () => buttons()[0].click())
        await act(async () => vi.advanceTimersByTimeAsync(300))
        expect(steps).toEqual(['add starts', 'add ends', 'remove starts', 'remove ends'])
        expect([pressed(), account]).toEqual([[false], []])
    })

    it('refuses a 21st match with a message', async () => {
        account = Array.from({ length: 20 }, (_, i) => 100 + i)
        await open(match(1))
        await click()
        expect(pressed()).toEqual([false])
        expect(toasts()).toEqual(['You can get alerts for up to 20 matches'])
        expect(addMyMatch).not.toHaveBeenCalled()
    })

    it('says the same when only the server knows that the list is full', async () => {
        await open(match(1))
        account = Array.from({ length: 20 }, (_, i) => 100 + i) // on another device
        await click()
        expect(pressed()).toEqual([false])
        expect(toasts()).toEqual(['You can get alerts for up to 20 matches'])
    })

    it('is offered for upcoming matches, and to turn it off while one is on', async () => {
        account = [2]
        await open(match(1, { status: 'finished' }), match(2, { status: 'live' }), match(3, { status: 'live' }))
        expect(pressed()).toEqual([true])
    })

    it('leaves the list at full time', async () => {
        account = [1]
        await open(match(1))
        act(() => watched.remove(1))
        expect(pressed()).toEqual([false])
        expect(removeMyMatch).not.toHaveBeenCalled() // the server has dropped it too
    })

    it('still works when the list can’t be loaded', async () => {
        fetchMyMatches.mockRejectedValue(error(503))
        await open(match(1))
        await click()
        expect(pressed()).toEqual([true])
    })

    it('is unavailable outside the app shell', () => {
        render(<Probe />)
        expect(watched.available).toBe(false)
    })
})

describe('the old list of this browser', () => {
    const minute = () => act(async () => vi.advanceTimersByTimeAsync(60_000))

    it('is added to the account once, a match at a time, and then gone', async () => {
        store(1, 2, 3)
        await open(match(1), match(2), match(3))
        expect([account, stored()]).toEqual([[1], [2, 3]])
        expect(pressed()).toEqual([true, true, true]) // those still on their way too
        await minute()
        expect([account, data]).toEqual([[1, 2, 3], {}])
        expect(addMyMatch.mock.calls).toEqual([[1], [2], [3]])
        expect(pressed()).toEqual([true, true, true])
    })

    it('is removed only after it worked: the rest waits for the next visit', async () => {
        store(1, 2)
        addMyMatch.mockRejectedValueOnce(error(503))
        const { unmount } = await open(match(1), match(2))
        await minute()
        expect([account, stored(), pressed()]).toEqual([[], [1, 2], [true, true]])
        unmount()
        await open(match(1))
        await minute()
        expect([account, data]).toEqual([[1, 2], {}])
    })

    it('stays while the account doesn’t answer', async () => {
        store(1)
        fetchMyMatches.mockRejectedValue(error(503))
        await open(match(1))
        await minute()
        expect(addMyMatch).not.toHaveBeenCalled()
        expect([stored(), pressed()]).toEqual([[1], [true]])
    })

    it.each([404, 410])('drops a match that is over or unknown (%s) and goes on', async (status) => {
        store(1, 2)
        addMyMatch.mockRejectedValueOnce(error(status))
        await open(match(1), match(2))
        await minute()
        expect([account, data, pressed()]).toEqual([[2], {}, [false, true]])
        expect(toasts()).toEqual([])
    })

    it('with a full account it stays here and isn’t shown as on', async () => {
        account = Array.from({ length: 19 }, (_, i) => 100 + i)
        store(1, 2)
        await open(match(1), match(2))
        await minute()
        expect([account.length, stored(), pressed()]).toEqual([20, [2], [true, false]])
        expect(toasts()).toEqual([])
    })

    it('one that is turned off meanwhile isn’t added', async () => {
        store(1, 2)
        await open(match(1), match(2))
        await click(1)
        await minute()
        expect([account, data, pressed()]).toEqual([[1], {}, [true, false]])
    })

    it('belongs to its user', async () => {
        data['fi-watched:u2'] = JSON.stringify([saved(9)])
        await open(match(9))
        await minute()
        expect([account, pressed()]).toEqual([[], [false]])
        expect(data['fi-watched:u2']).toBeTruthy()
    })
})
