// @vitest-environment jsdom
import React from 'react'
import { act, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContextObject } from '../../context/useAuth'
import { isTourOpen } from '../../utils/tourGate'
import PageTour from './PageTour'

// driver.js can't be loaded (offline, or gone after a deploy). An error thrown while handling
// that would be an unhandled rejection, which fails the whole test run.
const load = vi.hoisted(() => ({ optional: null }))
vi.mock('../../utils/recovery', () => ({ loadOptional: (...args) => load.optional(...args) }))

const updateUser = vi.fn()
const setItem = vi.fn()

beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    Object.defineProperty(window, 'localStorage', { value: { getItem: () => null, setItem }, configurable: true })
    vi.spyOn(console, 'error')
})

afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
})

describe('PageTour when driver.js does not load', () => {
    it.each([
        ['fails', () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'))],
        ['comes back empty', () => Promise.resolve(undefined)],
        ['has no driver', () => Promise.resolve({})],
    ])('skips the tour silently and marks nothing as seen when the import %s', async (_name, result) => {
        load.optional = vi.fn(result)
        const user = { id: `user${Math.random()}`, isAdmin: false, needsOnboarding: false, user_metadata: {} }
        render(
            <AuthContextObject.Provider value={{ user, supabase: { auth: { updateUser, getUser: vi.fn() } } }}>
                <MemoryRouter initialEntries={['/dashboard']}>
                    <PageTour id="dashboard" ready />
                </MemoryRouter>
            </AuthContextObject.Provider>,
        )
        await act(async () => vi.advanceTimersByTime(600))
        vi.useRealTimers()
        await act(() => new Promise((resolve) => setTimeout(resolve, 10)))

        expect(load.optional).toHaveBeenCalledOnce()
        expect(document.querySelector('.driver-popover')).toBeNull()
        expect(isTourOpen()).toBe(false)
        expect(updateUser).not.toHaveBeenCalled()
        expect(setItem).not.toHaveBeenCalled()
        expect(console.error).not.toHaveBeenCalled()
    })
})
