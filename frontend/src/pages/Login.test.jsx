// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { AuthContextObject } from '../context/useAuth'
import Login from './Login'

vi.mock('../services/publicApi', () => ({ fetchModelSummary: vi.fn(() => new Promise(() => {})) }))

const renderLogin = (auth, entry = '/login') =>
    render(
        <AuthContextObject.Provider value={{ supabase: { auth: { updateUser: vi.fn() } }, ...auth }}>
            <MemoryRouter initialEntries={[entry]}>
                <Routes>
                    <Route path="/login" element={<Login />} />
                    <Route path="/dashboard" element={<p>dashboard page</p>} />
                    <Route path="/admin" element={<p>admin page</p>} />
                    <Route path="/teams/81" element={<p>team page</p>} />
                </Routes>
            </MemoryRouter>
        </AuthContextObject.Provider>,
    )

const fill = async () => {
    await userEvent.type(screen.getByLabelText('Email'), 'fan@club.com')
    await userEvent.type(screen.getByLabelText('Password'), 'Barca2026!')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('Login', () => {
    it('sends a user to their dashboard', async () => {
        const signIn = vi.fn().mockResolvedValue({ data: { user: { app_metadata: {} } }, error: null })
        renderLogin({ signIn })
        await fill()
        expect(signIn).toHaveBeenCalledWith({ email: 'fan@club.com', password: 'Barca2026!' })
        expect(await screen.findByText('dashboard page')).toBeTruthy()
    })

    it('sends an admin to the admin overview', async () => {
        const signIn = vi.fn().mockResolvedValue({ data: { user: { app_metadata: { role: 'admin' } } }, error: null })
        renderLogin({ signIn })
        await fill()
        expect(await screen.findByText('admin page')).toBeTruthy()
    })

    it('returns to the page that required sign-in', async () => {
        const signIn = vi.fn().mockResolvedValue({ data: { user: { app_metadata: {} } }, error: null })
        renderLogin({ signIn }, { pathname: '/login', state: { from: { pathname: '/teams/81', search: '' } } })
        await fill()
        expect(await screen.findByText('team page')).toBeTruthy()
    })

    it('explains wrong credentials plainly', async () => {
        const signIn = vi.fn().mockResolvedValue({ data: {}, error: { message: 'Invalid login credentials' } })
        renderLogin({ signIn })
        await fill()
        expect((await screen.findByRole('alert')).textContent).toContain('don’t match an account')
    })

    it('shows an error when Google sign-in is not configured', async () => {
        const signInWithGoogle = vi.fn().mockRejectedValue(new Error('Unsupported provider: provider is not enabled'))
        renderLogin({ signIn: vi.fn(), signInWithGoogle })
        await userEvent.click(screen.getByRole('button', { name: /continue with google/i }))
        expect((await screen.findByRole('alert')).textContent).toContain('provider is not enabled')
    })
})
