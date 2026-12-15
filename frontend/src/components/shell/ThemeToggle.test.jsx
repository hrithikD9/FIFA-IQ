// @vitest-environment jsdom
import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ThemeToggle from './ThemeToggle'
import AppearanceSettings from '../profile/AppearanceSettings'
import { ThemeProvider } from '../../context/ThemeContext'
import { THEME_KEY } from '../../utils/theme'

// A device setting that can change while the page is open.
let deviceLight = false
let listeners = []
const html = document.documentElement

beforeEach(() => {
    deviceLight = false
    listeners = []
    // Node's own (unconfigured) localStorage hides jsdom's: an in-memory one, as in other tests.
    const data = {}
    Object.defineProperty(window, 'localStorage', {
        value: { getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = String(v)), removeItem: (k) => delete data[k] },
        configurable: true,
    })
    html.className = ''
    vi.stubGlobal('matchMedia', (query) => ({
        get matches() {
            return query === '(prefers-color-scheme: light)' && deviceLight
        },
        addEventListener: (_, fn) => listeners.push(fn),
        removeEventListener: (_, fn) => (listeners = listeners.filter((l) => l !== fn)),
    }))
})
afterEach(() => vi.unstubAllGlobals())

const setDevice = (light) => {
    deviceLight = light
    act(() => listeners.forEach((fn) => fn({ matches: light })))
}

const renderBoth = () =>
    render(
        <ThemeProvider>
            <ThemeToggle />
            <AppearanceSettings />
        </ThemeProvider>,
    )

describe('theme toggle and setting', () => {
    it('defaults to the device setting, dark when it has none', () => {
        renderBoth()
        expect([...html.classList]).toEqual(['dark'])
        expect(screen.getByRole('radio', { name: 'System' }).getAttribute('aria-checked')).toBe('true')
        expect(screen.getByRole('button', { name: 'Switch to light theme' })).toBeTruthy()
    })

    it('the top-bar button switches theme and saves the choice', () => {
        renderBoth()
        fireEvent.click(screen.getByRole('button', { name: 'Switch to light theme' }))
        expect([...html.classList]).toEqual(['light'])
        expect(localStorage.getItem(THEME_KEY)).toBe('light')
        expect(screen.getByRole('radio', { name: 'Light' }).getAttribute('aria-checked')).toBe('true')
        fireEvent.click(screen.getByRole('button', { name: 'Switch to dark theme' }))
        expect([...html.classList]).toEqual(['dark'])
        expect(localStorage.getItem(THEME_KEY)).toBe('dark')
    })

    it('keeps the saved choice after a reload', () => {
        localStorage.setItem(THEME_KEY, 'light')
        renderBoth()
        expect([...html.classList]).toEqual(['light'])
        expect(screen.getByRole('radio', { name: 'Light' }).getAttribute('aria-checked')).toBe('true')
    })

    it('"System" follows the device as it changes; a fixed choice does not', () => {
        renderBoth()
        fireEvent.click(screen.getByRole('radio', { name: 'System' }))
        expect(localStorage.getItem(THEME_KEY)).toBe('system')
        setDevice(true)
        expect([...html.classList]).toEqual(['light'])
        expect(screen.getByText('Following your device: light right now.')).toBeTruthy()
        setDevice(false)
        expect([...html.classList]).toEqual(['dark'])

        fireEvent.click(screen.getByRole('radio', { name: 'Dark' }))
        setDevice(true)
        expect([...html.classList]).toEqual(['dark'])
    })
})
