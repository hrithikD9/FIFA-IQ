// @vitest-environment jsdom
import React, { useEffect } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PushDeviceProvider } from '../../context/PushDeviceContext'
import { NotificationsContextObject } from '../../context/useNotifications'
import { fetchTeamMatches } from '../../services/footballApi'
import * as api from '../../services/notificationsApi'
import { KEY, noPushBrowser, pushBrowser } from '../../test/pushBrowser'
import { setLookingForInvitation } from '../../utils/invitationGate'
import { closeTour, openTour } from '../../utils/tourGate'
import { ToastProvider } from '../ToastContext'
import AskNotifications from './AskNotifications'
import AskWeeklyEmail from './AskWeeklyEmail'

vi.mock('../../services/notificationsApi')
vi.mock('../../services/footballApi', () => ({ fetchTeamMatches: vi.fn() }))

const BARCA = { id: 81, name: 'FC Barcelona', short_name: 'Barça', league: 'La Liga' }
const team = (id, short_name) => ({ id, name: short_name, short_name })
const RESULT = { home_team: team(81, 'Barça'), away_team: team(95, 'Valencia'), score: { home: 2, away: 1 }, utc_date: '2027-01-09T20:00:00Z' }
const NEXT = { home_team: team(77, 'Athletic'), away_team: team(81, 'Barça'), score: {}, utc_date: '2027-01-13T12:00:00Z' }
let server
let go
let people = 0

const proto = window.HTMLDialogElement.prototype
beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], now: new Date('2027-01-10T18:00:00Z') })
    vi.resetAllMocks()
    noPushBrowser()
    server = { available: true, ask: true, frequency: 'off' }
    api.fetchWeeklyEmail.mockImplementation(async () => ({ ...server }))
    api.saveWeeklyEmail.mockImplementation(async (frequency) => (Object.assign(server, { ask: false, frequency }), { frequency }))
    api.fetchDevices.mockImplementation(async () => ({ key: KEY, on: true, ask: true, devices: [] }))
    fetchTeamMatches.mockImplementation(async (id, { status }) => ({ matches: [status === 'finished' ? RESULT : NEXT] }))
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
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

const Way = () => {
    const navigate = useNavigate()
    useEffect(() => {
        go = navigate
    })
    return null
}
/** As in AppShell.jsx: a visit of someone new, unless `id` is given. */
const visit = async ({ path = '/dashboard', id = `fan-${++people}`, ms = 4000 } = {}) => {
    const page = (notice, extra = null) => (
        <MemoryRouter initialEntries={[path]}>
            <ToastProvider>
                <PushDeviceProvider userId={id}>
                    <NotificationsContextObject.Provider value={{ notice, community: true }}>
                        <Way />
                        <AskNotifications key={id} user={{ id, favoriteClub: BARCA }} />
                        <AskWeeklyEmail key={`email-${id}`} user={{ id, email: 'fan@x.io', favoriteClub: BARCA }} />
                        {extra}
                    </NotificationsContextObject.Provider>
                </PushDeviceProvider>
            </ToastProvider>
        </MemoryRouter>
    )
    const view = render(page(null))
    await wait(ms)
    return { ...view, id, show: (notice, extra) => view.rerender(page(notice, extra)) }
}
const wait = async (ms) => {
    await act(() => vi.advanceTimersByTimeAsync(0))
    for (let left = ms; left > 0; left -= 100) await act(() => vi.advanceTimersByTimeAsync(Math.min(left, 100)))
}
const box = () => screen.queryByRole('dialog', { name: 'Get Barça’s week by email?' })
const press = async (name) => {
    fireEvent.click(screen.getByRole('button', { name }))
    await wait(0)
}
/** Half an hour in the background, and back. */
const comeBack = async () => {
    for (const [state, ms] of [['hidden', 31 * 60_000], ['visible', 0]]) {
        Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
        fireEvent(document, new Event('visibilitychange'))
        vi.setSystemTime(Date.now() + ms)
    }
    await wait(5000)
}

describe('the question', () => {
    it('comes on the Dashboard, with the club’s real result and next match and where it goes', async () => {
        await visit()
        expect(box().textContent).toContain('Every Monday morning: results, the table, what comes next and your points against the AI. Nothing else, and you can stop with one tap.')
        expect(box().textContent).toContain('Barça’s weekValencia2–1AthleticWednesday')
        expect(box().textContent).toContain('It goes to fan@x.io')
        expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Yes, email me', 'No, thanks'])
        expect(document.activeElement).toBe(box().querySelector('h2')) // a key pressed now answers nothing
        expect(proto.showModal).toHaveBeenCalledTimes(1)
        expect(api.saveWeeklyEmail).not.toHaveBeenCalled()
    })

    it('without the matches it shows no made-up ones', async () => {
        fetchTeamMatches.mockRejectedValue(new Error('down'))
        await visit()
        expect(box().textContent).toContain('Barça’s weekResultsWhat comes next')
    })

    it('yes', async () => {
        await visit()
        await press('Yes, email me')
        expect(api.saveWeeklyEmail.mock.calls).toEqual([['weekly', 'dashboard']])
        expect(box()).toBeNull()
        screen.getByText('You’ll get it by email')
        expect(document.body.style.overflow).toBe('')
    })

    it('a yes that can’t be saved: the box stays and says so', async () => {
        api.saveWeeklyEmail.mockRejectedValueOnce(new Error('down'))
        await visit()
        await press('Yes, email me')
        expect(screen.getByRole('alert').textContent).toBe('Couldn’t save. Please try again.')
        await press('Yes, email me')
        expect(box()).toBeNull()
        expect(server.frequency).toBe('weekly')
    })

    it.each([
        ['“No, thanks”', () => press('No, thanks')],
        ['closing it with Escape', async () => (fireEvent(box(), new Event('cancel', { cancelable: true })), wait(0))],
    ])('%s is a no, and it is saved', async (_, answer) => {
        await visit()
        await answer()
        expect(box()).toBeNull()
        expect(api.saveWeeklyEmail.mock.calls).toEqual([['off', 'dashboard']])
        await comeBack()
        expect(box()).toBeNull()
    })
})

describe('when', () => {
    it('only on the Dashboard, and also after coming there from another page', async () => {
        await visit({ path: '/league', ms: 10_000 })
        expect(box()).toBeNull()
        expect(api.fetchWeeklyEmail).not.toHaveBeenCalled()
        act(() => go('/dashboard'))
        await wait(4000)
        expect(box()).not.toBeNull()
    })

    it('someone who was asked, or while it is switched off: nothing, and the server is asked once in a visit', async () => {
        server = { available: false, ask: false, frequency: 'off' }
        await visit({ ms: 20_000 })
        expect(box()).toBeNull()
        expect(api.fetchWeeklyEmail).toHaveBeenCalledTimes(1)
        expect(fetchTeamMatches).not.toHaveBeenCalled()
        await comeBack()
        expect(api.fetchWeeklyEmail).toHaveBeenCalledTimes(2)
    })

    it('the server doesn’t answer: it tries again later', async () => {
        api.fetchWeeklyEmail.mockRejectedValueOnce(new Error('asleep'))
        await visit({ ms: 20_000 })
        expect(box()).toBeNull()
        await wait(20_000)
        expect(box()).not.toBeNull()
    })

    it('waits while something is open or loading', async () => {
        const { show } = await visit({ ms: 1000 })
        show(null, <div role="dialog">the menu</div>)
        await wait(10_000)
        expect(box()).toBeNull()
        show(null)
        await wait(4000)
        expect(box()).not.toBeNull()
    })

    it('waits for the server’s answer about an invitation to Community', async () => {
        setLookingForInvitation(true)
        await visit({ ms: 10_000 })
        expect(box()).toBeNull()
        setLookingForInvitation(false)
        await wait(4000)
        expect(box()).not.toBeNull()
    })
})

describe('never two boxes in one visit', () => {
    it('the question about notifications goes first; this one comes in a later visit', async () => {
        pushBrowser()
        await visit({ ms: 6000 })
        screen.getByRole('dialog', { name: /Never miss a/ })
        expect(box()).toBeNull()
        await press('Not now')
        await wait(20_000)
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(api.fetchWeeklyEmail).not.toHaveBeenCalled()
        await comeBack()
        expect(box()).not.toBeNull()
    })

    it('that one doesn’t ask, because it is switched off: then this one does', async () => {
        pushBrowser()
        api.fetchDevices.mockImplementation(async () => ({ key: KEY, on: true, ask: false, devices: [] }))
        await visit({ ms: 9000 })
        expect(box()).not.toBeNull()
    })

    it.each(['/dashboard', '/teams'])('an invitation to Community was shown on %s: not in this visit', async (path) => {
        const { show } = await visit({ path, ms: 1000 })
        show({ id: 1, kind: 'community_invite' })
        await wait(2000)
        show(null)
        act(() => go('/dashboard'))
        await wait(20_000)
        expect(box()).toBeNull()
        await comeBack()
        expect(box()).not.toBeNull()
    })

    it('a page tour was open', async () => {
        await visit({ ms: 1000 })
        openTour()
        await wait(1000)
        closeTour()
        await wait(20_000)
        expect(box()).toBeNull()
    })

    it('not again after the shell was built again in the same visit', async () => {
        const { unmount, id } = await visit()
        api.saveWeeklyEmail.mockRejectedValue(new Error('down')) // so the server doesn’t know the answer
        await press('No, thanks')
        unmount()
        await visit({ id, ms: 20_000 })
        expect(box()).toBeNull()
    })
})
