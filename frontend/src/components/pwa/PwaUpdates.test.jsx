// @vitest-environment jsdom
import React from 'react'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../ToastContext'
import PwaUpdates from './PwaUpdates'

const sw = vi.hoisted(() => ({ options: null }))
vi.mock('virtual:pwa-register/react', () => ({
    useRegisterSW: (options) => {
        sw.options = options
        return { needRefresh: [false, vi.fn()], offlineReady: [false, vi.fn()], updateServiceWorker: vi.fn() }
    },
}))

const renderUpdates = () =>
    render(
        <ToastProvider>
            <PwaUpdates />
        </ToastProvider>,
    )

describe('PwaUpdates', () => {
    afterEach(() => vi.unstubAllGlobals())

    it('says nothing while the app is up to date', () => {
        renderUpdates()
        expect(screen.queryByText('New version available')).toBeNull()
    })

    it('offers Refresh once a new version has taken over, and reloads into it', async () => {
        const reload = vi.fn()
        vi.stubGlobal('location', { ...window.location, reload })
        renderUpdates()
        act(() => sw.options.onNeedReload())
        expect(screen.getByText('New version available')).toBeTruthy()
        await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
        expect(reload).toHaveBeenCalled()
        expect(screen.queryByText('New version available')).toBeNull()
    })
})
