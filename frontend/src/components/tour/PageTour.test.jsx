// @vitest-environment jsdom
import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { driver } from 'driver.js'
import { AuthContextObject } from '../../context/useAuth'
import { isTourOpen } from '../../utils/tourGate'
import { ToastProvider } from '../ToastContext'
import { useToast } from '../useToast'
import PageTour from './PageTour'

// The real driver.js is exercised in PageTour.driver.test.jsx; here we only check
// when the tour starts and what happens when it ends.
vi.mock('driver.js', () => ({ driver: vi.fn() }))

let config
let instance

let uid = 'u0' // a new user per test: what one has seen is also kept in memory
const user = (extra = {}) => ({ id: uid, isAdmin: false, needsOnboarding: false, user_metadata: {}, ...extra })

const Page = ({ ready, auth, blocker }) => (
    <AuthContextObject.Provider value={auth}>
        {blocker}
        <button data-tour="notifications">bell</button>
        <PageTour id="dashboard" ready={ready} />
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

const makeAuth = (u = user(), updateUser = vi.fn().mockResolvedValue({ data: {}, error: null })) => ({
    user: u,
    supabase: { auth: { updateUser, getUser: vi.fn().mockResolvedValue({ data: { user: u } }) } },
})
const saved = (id = uid) => JSON.parse(window.localStorage.getItem(`fi-tours:${id}`) ?? 'null')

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
    uid = `user${Math.random()}`
    Object.defineProperty(window, 'localStorage', { value: memory(), configurable: true })
    vi.useFakeTimers()
    config = null
    instance = { drive: vi.fn(), destroy: vi.fn(() => config.onDestroyed?.()), isLastStep: () => false, isFirstStep: () => false }
    driver.mockImplementation((c) => {
        config = c
        return instance
    })
})

afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
})

describe('PageTour', () => {
    it('starts once the page is ready, with the steps for what is on the page', async () => {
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
        expect(saved()).toEqual({ round: 0, dashboard: true })
        await act(async () => {})
        expect(auth.supabase.auth.updateUser).toHaveBeenCalledWith({ data: { onboarding_tours: { round: 0, dashboard: true } } })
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
        expect(saved()).toEqual({ round: 0, dashboard: true })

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
        expect(saved()).toEqual({ round: 0, dashboard: true })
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

    it('adds Skip all tours on the first step only, which marks every tour seen', async () => {
        const auth = makeAuth()
        renderTour({ auth })
        await wait(600)
        const render_ = (first) => {
            const footer = document.createElement('div')
            config.onPopoverRender({ wrapper: document.createElement('div'), footer }, { driver: { ...instance, isFirstStep: () => first } })
            return [...footer.querySelectorAll('button')]
        }
        expect(render_(false).map((b) => b.textContent)).toEqual(['Skip'])
        const buttons = render_(true)
        expect(buttons.map((b) => b.textContent)).toEqual(['Skip', 'Skip all tours'])
        act(() => buttons[1].click())
        expect(saved()).toEqual({ round: 0, all: true })
        await act(async () => {})
        expect(auth.supabase.auth.updateUser).toHaveBeenCalledWith({ data: { onboarding_tours: { round: 0, all: true } } })
    })

    it('does not start after Skip all tours, and starts again after a replay', async () => {
        renderTour({ auth: makeAuth(user({ user_metadata: { onboarding_tours: { round: 1, all: true } } })) })
        await wait(5000)
        expect(driver).not.toHaveBeenCalled()
        renderTour({ auth: makeAuth(user({ id: 'u5', user_metadata: { onboarding_tour_done: true, onboarding_tours: { round: 1 } } })) })
        await wait(600)
        expect(instance.drive).toHaveBeenCalledOnce()
    })

    it.each([
        ['an error', <div role="alert">Couldn’t load</div>],
        ['a loading placeholder', <div data-loading aria-hidden="true" />],
        ['an open search list', <ul role="listbox" />],
    ])('waits while %s is showing', async (_, blocker) => {
        const { rerender } = renderTour({ auth: makeAuth(), blocker })
        await wait(5000)
        expect(driver).not.toHaveBeenCalled()
        rerender({ blocker: null })
        await wait(1000)
        expect(instance.drive).toHaveBeenCalledOnce()
    })

    it('waits while the user is typing in a field', async () => {
        renderTour({ auth: makeAuth(), blocker: <input aria-label="Search" /> })
        screen.getByLabelText('Search').focus()
        await wait(5000)
        expect(driver).not.toHaveBeenCalled()
        screen.getByLabelText('Search').blur()
        await wait(1000)
        expect(instance.drive).toHaveBeenCalledOnce()
    })

    it('does not start on a link to a section of the page', async () => {
        renderTour({ auth: makeAuth(), entry: '/dashboard#settings' })
        await wait(5000)
        expect(driver).not.toHaveBeenCalled()
    })

    it('closes, still unseen, when moving to another address on the same route', async () => {
        render(
            <MemoryRouter initialEntries={['/teams/81']}>
                <AuthContextObject.Provider value={makeAuth()}>
                    <button data-tour="follow">follow</button>
                    <Link to="/teams/86">next team</Link>
                    <Routes>
                        <Route path="/teams/:id" element={<PageTour id="team" ready />} />
                    </Routes>
                </AuthContextObject.Provider>
            </MemoryRouter>,
        )
        await wait(600)
        expect(instance.drive).toHaveBeenCalledOnce()
        fireEvent.click(screen.getByText('next team'))
        expect(instance.destroy).toHaveBeenCalledOnce()
        expect(isTourOpen()).toBe(false)
        expect(saved()).toBeNull()
        await wait(600) // the next team's page is a new visit
        expect(instance.drive).toHaveBeenCalledTimes(2)
    })

    it('holds toasts while it is open and shows the newest 3 when it closes', async () => {
        let toast
        const Grab = () => {
            const value = useToast()
            React.useEffect(() => {
                toast = value
            })
            return null
        }
        render(
            <MemoryRouter>
                <ToastProvider>
                    <Grab />
                    <Page ready auth={makeAuth()} />
                </ToastProvider>
            </MemoryRouter>,
        )
        await wait(600)
        act(() => ['one', 'two', 'three', 'four'].forEach((t) => toast.info(t)))
        await wait(10_000) // longer than a toast lasts
        expect(document.querySelectorAll('[data-toast]')).toHaveLength(0)

        act(() => config.onDestroyed())
        const shown = () => [...document.querySelectorAll('[data-toast]')].map((el) => el.textContent)
        expect(shown()).toEqual(['two', 'three', 'four'])
        await act(async () => vi.advanceTimersByTime(4000)) // their time starts now
        expect(shown()).toHaveLength(3)
        await act(async () => vi.advanceTimersByTime(300))
        expect(shown()).toEqual([])
    })

    it('closes without marking it done when the page unmounts mid-tour', async () => {
        const auth = makeAuth()
        const { unmount } = renderTour({ auth })
        await wait(600)
        unmount()
        expect(instance.destroy).toHaveBeenCalled()
        expect(saved()).toBeNull()
    })
})
