// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { AuthContextObject } from '../context/useAuth'
import Navbar from './Navbar'

const renderNav = (auth) =>
    render(
        <AuthContextObject.Provider value={auth}>
            <MemoryRouter>
                <Navbar />
            </MemoryRouter>
        </AuthContextObject.Provider>,
    )

describe('Navbar', () => {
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
