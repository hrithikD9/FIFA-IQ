// @vitest-environment jsdom
import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContextObject } from '../../context/useAuth'
import PageTour from './PageTour'

// The real driver.js in jsdom: controls, progress, keyboard and focus.

const memory = () => {
    const data = {}
    return { getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = String(v)) }
}

let uid = 'u0' // a new user per test: what one has seen is also kept in memory
const auth = () => ({ user: { id: uid, isAdmin: false, needsOnboarding: false, user_metadata: {} }, supabase: { auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }), updateUser: vi.fn().mockResolvedValue({ error: null }) } } })

const renderTour = (value = auth()) => {
    render(
        <AuthContextObject.Provider value={value}>
            <MemoryRouter initialEntries={['/dashboard']}>
                <button data-tour="notifications">bell</button>
                <button data-tour="account">account</button>
                <PageTour id="dashboard" ready />
            </MemoryRouter>
        </AuthContextObject.Provider>,
    )
    return value
}

const saved = () => JSON.parse(window.localStorage.getItem(`fi-tours:${uid}`))
const start = async () => {
    await act(async () => vi.advanceTimersByTime(600))
    await act(() => vi.dynamicImportSettled()) // driver.js loads when the tour starts
}
const popover = () => document.querySelector('.driver-popover')
const progress = () => popover().querySelector('.driver-popover-progress-text').textContent
const button = (name) => screen.getByRole('button', { name })

beforeEach(() => {
    uid = `user${Math.random()}`
    Object.defineProperty(window, 'localStorage', { value: memory(), configurable: true })
    // Reduced motion: no animation, so every step renders at once.
    window.matchMedia = vi.fn((query) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} }))
    Element.prototype.scrollIntoView = vi.fn()
    vi.useFakeTimers()
})

afterEach(() => {
    vi.useRealTimers()
    delete window.matchMedia
})

describe('PageTour with driver.js', () => {
    it('steps through with Next and Back, showing progress, and Finish marks it done', async () => {
        const value = renderTour()
        await start()
        expect(popover().textContent).toContain('Welcome to FIFA-IQ')
        expect(progress()).toBe('1 / 4')

        fireEvent.click(button('Next'))
        expect(popover().textContent).toContain('Notifications')
        expect(progress()).toBe('2 / 4')
        fireEvent.click(button('Back'))
        expect(progress()).toBe('1 / 4')

        fireEvent.click(button('Next'))
        fireEvent.click(button('Next'))
        fireEvent.click(button('Next'))
        expect(popover().textContent).toContain('You can replay them all from your profile.')
        expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull()
        fireEvent.click(button('Finish'))
        await act(async () => {})
        expect(popover()).toBeNull()
        expect(saved()).toEqual({ round: 0, dashboard: true })
        expect(value.supabase.auth.updateUser).toHaveBeenCalledWith({ data: { onboarding_tours: { round: 0, dashboard: true } } })
    })

    it('Skip closes it and marks it done', async () => {
        renderTour()
        await start()
        fireEvent.click(button('Skip'))
        await act(async () => {})
        expect(popover()).toBeNull()
        expect(saved()).toEqual({ round: 0, dashboard: true })
    })

    it('Skip all tours is on the first step, reachable by keyboard, and marks them all seen', async () => {
        renderTour()
        await start()
        const all = button('Skip all tours')
        button('Next').focus()
        fireEvent.keyDown(document.activeElement, { key: 'Tab' })
        expect(document.activeElement).toBe(all)
        fireEvent.click(button('Next'))
        expect(screen.queryByRole('button', { name: 'Skip all tours' })).toBeNull()
        fireEvent.click(button('Back'))
        fireEvent.click(button('Skip all tours'))
        await act(async () => {})
        expect(popover()).toBeNull()
        expect(saved()).toEqual({ round: 0, all: true })
    })

    it('Esc closes it and marks it done', async () => {
        renderTour()
        await start()
        fireEvent.keyUp(document, { key: 'Escape' })
        fireEvent.keyDown(document, { key: 'Escape' })
        await act(async () => {})
        expect(popover()).toBeNull()
        expect(saved()).toEqual({ round: 0, dashboard: true })
    })

    it('keeps keyboard focus inside the popover', async () => {
        renderTour()
        await start()
        fireEvent.click(button('Next')) // a highlighted step: Skip, Back, Next
        const inside = [button('Skip'), button('Back'), button('Next')]
        inside[2].focus()
        fireEvent.keyDown(document.activeElement, { key: 'Tab' })
        expect(document.activeElement).toBe(inside[0])
        fireEvent.keyDown(document.activeElement, { key: 'Tab', shiftKey: true })
        expect(document.activeElement).toBe(inside[2])
        for (let i = 0; i < 5; i += 1) {
            fireEvent.keyDown(document.activeElement, { key: 'Tab' })
            expect(popover().contains(document.activeElement)).toBe(true)
        }
    })
})
