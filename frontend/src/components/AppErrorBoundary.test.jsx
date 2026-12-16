// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AppErrorBoundary from './AppErrorBoundary'

const Crash = ({ error }) => {
    throw error
}

beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    window.__fifaRecover = vi.fn(() => true)
    window.__fifaHardReload = vi.fn()
})

afterEach(() => {
    vi.restoreAllMocks()
    delete window.__fifaRecover
    delete window.__fifaHardReload
})

describe('AppErrorBoundary', () => {
    it('shows the app when nothing goes wrong', () => {
        render(
            <AppErrorBoundary>
                <p>FIFA-IQ</p>
            </AppErrorBoundary>,
        )
        expect(screen.getByText('FIFA-IQ')).toBeTruthy()
    })

    it('shows a friendly screen with Reload instead of a blank page when the app crashes', async () => {
        render(
            <AppErrorBoundary>
                <Crash error={new TypeError("Cannot read properties of undefined (reading 'map')")} />
            </AppErrorBoundary>,
        )
        expect(screen.getByRole('heading', { name: 'Something went wrong' })).toBeTruthy()
        expect(window.__fifaRecover).not.toHaveBeenCalled()
        await userEvent.click(screen.getByRole('button', { name: 'Reload' }))
        expect(window.__fifaHardReload).toHaveBeenCalled()
    })

    it('reloads by itself when a chunk of an old build is missing', () => {
        render(
            <AppErrorBoundary>
                <Crash error={new TypeError('Failed to fetch dynamically imported module: /assets/ModelCheck-OLD.js')} />
            </AppErrorBoundary>,
        )
        expect(window.__fifaRecover).toHaveBeenCalledTimes(1)
        expect(screen.getByRole('heading', { name: 'Updating FIFA-IQ…' })).toBeTruthy()
    })

    it('offers Reload when reloading has already been tried', () => {
        window.__fifaRecover = vi.fn(() => false)
        render(
            <AppErrorBoundary>
                <Crash error={new TypeError('Failed to fetch dynamically imported module: /assets/ModelCheck-OLD.js')} />
            </AppErrorBoundary>,
        )
        expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy()
    })
})
