// @vitest-environment jsdom
import React from 'react'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContextObject } from '../context/useAuth'
import { fetchStatus } from '../services/publicApi'
import Navbar from './Navbar'

vi.mock('../services/publicApi', () => ({ fetchStatus: vi.fn() }))
beforeEach(() => {
    fetchStatus.mockResolvedValue({ demo: false, news: false })
})

const renderNav = (auth) =>
    render(
        <AuthContextObject.Provider value={auth}>
            <MemoryRouter>
                <Navbar />
            </MemoryRouter>
        </AuthContextObject.Provider>,
    )

describe('Navbar', () => {
    it('leads everyone to News, but only while it is switched on', async () => {
        fetchStatus.mockResolvedValue({ demo: false, news: true })
        const { unmount } = renderNav({ isAuthenticated: false, user: null, logout: vi.fn() })
        expect((await screen.findByRole('link', { name: 'News' })).getAttribute('href')).toBe('/news')
        unmount()
        for (const answer of [{ demo: false, news: false }, new Error('down')]) {
            if (answer instanceof Error) fetchStatus.mockRejectedValue(answer)
            else fetchStatus.mockResolvedValue(answer)
            const nav = renderNav({ isAuthenticated: false, user: null, logout: vi.fn() })
            await act(async () => {})
            expect(screen.queryByRole('link', { name: 'News' })).toBeNull()
            nav.unmount()
        }
    })

    it('offers sign-in and sign-up to visitors, without app links', () => {
        renderNav({ isAuthenticated: false, user: null, logout: vi.fn() })
        expect(screen.getByRole('link', { name: 'Get started' }).getAttribute('href')).toBe('/signup')
        expect(screen.queryByRole('link', { name: 'Fixtures' })).toBeNull()
    })

    it('sends admins to the admin overview and can sign out', async () => {
        const logout = vi.fn().mockResolvedValue()
        renderNav({ isAuthenticated: true, user: { firstName: 'Ada', fullName: 'Ada Admin', email: 'a@x.io', isAdmin: true }, logout })
        expect(screen.getByRole('link', { name: /admin/i }).getAttribute('href')).toBe('/admin')
        expect(screen.getByRole('link', { name: 'Fixtures' })).toBeTruthy()
        await userEvent.click(screen.getByRole('button', { name: /ada/i }))
        await userEvent.click(screen.getByRole('menuitem', { name: /sign out/i }))
        expect(logout).toHaveBeenCalledOnce()
    })
})
