// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../ToastContext'
import PwaUpdates from './PwaUpdates'

const sw = vi.hoisted(() => ({ needRefresh: false, updateServiceWorker: vi.fn() }))
vi.mock('virtual:pwa-register/react', () => ({
    useRegisterSW: () => ({
        needRefresh: [sw.needRefresh, vi.fn()],
        offlineReady: [false, vi.fn()],
        updateServiceWorker: sw.updateServiceWorker,
    }),
}))

const renderUpdates = () =>
    render(
        <ToastProvider>
            <PwaUpdates />
        </ToastProvider>,
    )

describe('PwaUpdates', () => {
    it('says nothing while the app is up to date', () => {
        sw.needRefresh = false
        renderUpdates()
        expect(screen.queryByText('New version available')).toBeNull()
    })

    it('offers Refresh when a new version is deployed, and switches to it', async () => {
        sw.needRefresh = true
        renderUpdates()
        expect(screen.getByText('New version available')).toBeTruthy()
        await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
        expect(sw.updateServiceWorker).toHaveBeenCalledWith(true)
        expect(screen.queryByText('New version available')).toBeNull()
    })
})
