// @vitest-environment jsdom
import React from 'react'
import { act, render } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { driver } from 'driver.js'
import { AuthContextObject } from '../../context/useAuth'
import DashboardTour from './DashboardTour'

// The real driver.js is exercised in DashboardTour.driver.test.jsx; here we only check
// when the tour starts and what happens when it ends.
vi.mock('driver.js', () => ({ driver: vi.fn() }))

let config
let instance

const user = (extra = {}) => ({ id: 'u1', isAdmin: false, needsOnboarding: false, user_metadata: {}, ...extra })

const StateProbe = () => <p data-testid="state">{JSON.stringify(useLocation().state)}</p>

const Page = ({ ready, auth, blocker }) => (
    <AuthContextObject.Provider value={auth}>
        {blocker}
        <button data-tour="notifications">bell</button>
        <DashboardTour ready={ready} />
        <StateProbe />
    </AuthContextObject.Provider>
)

const renderTour = ({ ready = true, auth, entry = '/dashboard', blocker = null }) => {
    const view = render(
        <MemoryRouter initialEntries={[entry]}>
            <Routes>
                <Route path="/dashboard" element={<Page ready={ready} auth={auth} blocker={blocker} />} />
            </Routes>
        </MemoryRouter>,
    )
    const rerender = (next) =>
        view.rerender(
            <MemoryRouter initialEntries={[entry]}>
                <Routes>
                    <Route path="/dashboard" element={<Page ready={ready} auth={auth} blocker={blocker} {...next} />} />
                </Routes>
            </MemoryRouter>,
        )
    return { ...view, rerender }
}

const makeAuth = (u = user(), updateUser = vi.fn().mockResolvedValue({ data: {}, error: null })) => ({ user: u, supabase: { auth: { updateUser } } })

const wait = async (ms) => {
    await act(async () => vi.advanceTimersByTime(ms))
    await act(() => vi.dynamicImportSettled())
}

// Node's own (unconfigured) localStorage hides jsdom's: tests use an in-memory one, as elsewhere.
const memory = () => {
    const data = {}
    return { getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = String(v)) }
}

beforeEach(() => {
    Object.defineProperty(window, 'localStorage', { value: memory(), configurable: true })
    vi.useFakeTimers()
    config = null
    instance = { drive: vi.fn(), destroy: vi.fn(() => config.onDestroyed?.()), isLastStep: () => false }
    driver.mockImplementation((c) => {
        config = c
        return instance
    })
})

afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
})

describe('DashboardTour', () => {
    it('starts once the dashboard is ready, with the steps for what is on the page', async () => {
        const auth = makeAuth()
        const { rerender } = renderTour({ ready: false, auth })
        await wait(5000)
        expect(driver).not.toHaveBeenCalled()

        rerender({ ready: true })
        await wait(600)
        expect(instance.drive).toHaveBeenCalledOnce()
        expect(config.steps.map((s) => s.popover.title)).toEqual(['Welcome to FIFA-IQ', 'Notifications', 'You’re all set'])
        expect(config).toMatchObject({ showProgress: true, progressText: '{{current}} / {{total}}', allowClose: true, allowKeyboardControl: true })
    })

    it('does not start for a user who has done it (account flag or this browser)', async () => {
        renderTour({ auth: makeAuth(user({ user_metadata: { onboarding_tour_done: true } })) })
        await wait(5000)
        window.localStorage.setItem('fi-tour-done:u2', '1')
        renderTour({ auth: makeAuth(user({ id: 'u2' })) })
        await wait(5000)
        expect(driver).not.toHaveBeenCalled()
    })

    it('does not start for admins or before profile setup is finished', async () => {
        renderTour({ auth: makeAuth(user({ isAdmin: true })) })
        renderTour({ auth: makeAuth(user({ id: 'u3', needsOnboarding: true })) })
        await wait(5000)
        expect(driver).not.toHaveBeenCalled()
    })

    it('waits while a dialog or error is showing, then starts', async () => {
        const auth = makeAuth()
        const { rerender } = renderTour({ auth, blocker: <div role="dialog">notifications</div> })
        await wait(5000)
        expect(driver).not.toHaveBeenCalled()
        rerender({ blocker: null })
        await wait(1000)
        expect(instance.drive).toHaveBeenCalledOnce()
    })

    it('marks it done on Finish, Skip or Esc: in this browser and on the account', async () => {
        const auth = makeAuth()
        renderTour({ auth })
        await wait(600)
        act(() => config.onDestroyed())
        expect(window.localStorage.getItem('fi-tour-done:u1')).toBe('1')
        await act(async () => {})
        expect(auth.supabase.auth.updateUser).toHaveBeenCalledWith({ data: { onboarding_tour_done: true } })
    })

    it('adds a Skip button that ends the tour and marks it done', async () => {
        const auth = makeAuth()
        renderTour({ auth })
        await wait(600)
        const footer = document.createElement('div')
        config.onPopoverRender({ wrapper: document.createElement('div'), footer }, { driver: instance })
        const skip = footer.querySelector('button')
        expect(skip.textContent).toBe('Skip')
        act(() => skip.click())
        expect(instance.destroy).toHaveBeenCalled()
        expect(window.localStorage.getItem('fi-tour-done:u1')).toBe('1')

        // The last step has Finish instead.
        const lastFooter = document.createElement('div')
        config.onPopoverRender({ wrapper: document.createElement('div'), footer: lastFooter }, { driver: { ...instance, isLastStep: () => true } })
        expect(lastFooter.querySelector('button')).toBeNull()
    })

    it('keeps the local flag and shows nothing when saving to the account fails', async () => {
        const auth = makeAuth(user(), vi.fn().mockRejectedValue(new Error('offline')))
        const { container } = renderTour({ auth })
        await wait(600)
        act(() => config.onDestroyed())
        await act(async () => {})
        expect(window.localStorage.getItem('fi-tour-done:u1')).toBe('1')
        expect(container.querySelector('[role="alert"]')).toBeNull()
    })

    it('does not start again when the saved flag comes back as a new user object (USER_UPDATED)', async () => {
        const auth = makeAuth()
        const { rerender } = renderTour({ auth })
        await wait(600)
        act(() => config.onDestroyed())
        rerender({ auth: { ...auth, user: user({ user_metadata: { onboarding_tour_done: true } }) } })
        rerender({ auth: { ...auth, user: user() } }) // even a stale copy without the flag
        await wait(5000)
        expect(driver).toHaveBeenCalledOnce()
    })

    it('replays for a user who has done it, and clears the replay request', async () => {
        const auth = makeAuth(user({ user_metadata: { onboarding_tour_done: true } }))
        const { getByTestId } = renderTour({ auth, entry: { pathname: '/dashboard', state: { tour: 'replay' } } })
        expect(getByTestId('state').textContent).toBe('{"tour":"replay"}')
        await wait(600)
        expect(instance.drive).toHaveBeenCalledOnce()
        expect(getByTestId('state').textContent).toBe('{}')
        act(() => config.onDestroyed())
        await act(async () => {})
        expect(auth.supabase.auth.updateUser).not.toHaveBeenCalled() // already on the account
    })

    it('closes without marking it done when the dashboard unmounts mid-tour', async () => {
        const auth = makeAuth()
        const { unmount } = renderTour({ auth })
        await wait(600)
        unmount()
        expect(instance.destroy).toHaveBeenCalled()
        expect(window.localStorage.getItem('fi-tour-done:u1')).toBeNull()
    })
})
