// @vitest-environment jsdom
import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContextObject } from '../../context/useAuth'
import DashboardTour from './DashboardTour'

// The real driver.js in jsdom: controls, progress, keyboard and focus.

const memory = () => {
    const data = {}
    return { getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = String(v)) }
}

const auth = () => ({ user: { id: 'u1', isAdmin: false, needsOnboarding: false, user_metadata: {} }, supabase: { auth: { updateUser: vi.fn().mockResolvedValue({ error: null }) } } })

const renderTour = (value = auth()) => {
    render(
        <AuthContextObject.Provider value={value}>
            <MemoryRouter initialEntries={['/dashboard']}>
                <button data-tour="notifications">bell</button>
                <button data-tour="account">account</button>
                <DashboardTour ready />
            </MemoryRouter>
        </AuthContextObject.Provider>,
    )
    return value
}

const start = async () => {
    await act(async () => vi.advanceTimersByTime(600))
    await act(() => vi.dynamicImportSettled()) // driver.js loads when the tour starts
}
const popover = () => document.querySelector('.driver-popover')
const progress = () => popover().querySelector('.driver-popover-progress-text').textContent
const button = (name) => screen.getByRole('button', { name })

beforeEach(() => {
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

describe('DashboardTour with driver.js', () => {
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
        expect(popover().textContent).toContain('You can replay this tour from your profile.')
        expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull()
        fireEvent.click(button('Finish'))
        await act(async () => {})
        expect(popover()).toBeNull()
        expect(window.localStorage.getItem('fi-tour-done:u1')).toBe('1')
        expect(value.supabase.auth.updateUser).toHaveBeenCalledWith({ data: { onboarding_tour_done: true } })
    })

    it('Skip closes it and marks it done', async () => {
        renderTour()
        await start()
        fireEvent.click(button('Skip'))
        await act(async () => {})
        expect(popover()).toBeNull()
        expect(window.localStorage.getItem('fi-tour-done:u1')).toBe('1')
    })

    it('Esc closes it and marks it done', async () => {
        renderTour()
        await start()
        fireEvent.keyUp(document, { key: 'Escape' })
        fireEvent.keyDown(document, { key: 'Escape' })
        await act(async () => {})
        expect(popover()).toBeNull()
        expect(window.localStorage.getItem('fi-tour-done:u1')).toBe('1')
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
