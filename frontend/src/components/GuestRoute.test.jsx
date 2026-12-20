// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AuthContextObject } from '../context/useAuth'
import GuestRoute from './GuestRoute'

const renderAt = (auth, entry = '/login') =>
    render(
        <AuthContextObject.Provider value={auth}>
            <MemoryRouter initialEntries={[entry]}>
                <Routes>
                    <Route path="/login" element={<GuestRoute><p>login form</p></GuestRoute>} />
                    <Route path="/signup" element={<GuestRoute><p>signup form</p></GuestRoute>} />
                    <Route path="/dashboard" element={<p>dashboard page</p>} />
                    <Route path="/admin" element={<p>admin page</p>} />
                    <Route path="/teams/81" element={<p>team page</p>} />
                </Routes>
            </MemoryRouter>
        </AuthContextObject.Provider>,
    )

const signedIn = (user) => ({ isAuthenticated: true, loading: false, user })

describe('GuestRoute', () => {
    it.each(['/login', '/signup'])('sends a signed-in user from %s to their dashboard', (entry) => {
        renderAt(signedIn({ id: 'u1', isAdmin: false }), entry)
        expect(screen.getByText('dashboard page')).toBeTruthy()
    })

    it('sends a signed-in admin to the admin overview', () => {
        renderAt(signedIn({ id: 'a1', isAdmin: true }), '/signup')
        expect(screen.getByText('admin page')).toBeTruthy()
    })

    it('returns a signed-in user to the page that sent them to sign in', () => {
        renderAt(signedIn({ id: 'u1', isAdmin: false }), { pathname: '/login', state: { from: { pathname: '/teams/81' } } })
        expect(screen.getByText('team page')).toBeTruthy()
    })

    it('shows the form to signed-out visitors', () => {
        renderAt({ isAuthenticated: false, loading: false, user: null })
        expect(screen.getByText('login form')).toBeTruthy()
    })

    it('shows the form while the session is still loading', () => {
        renderAt({ isAuthenticated: false, loading: true, user: null }, '/signup')
        expect(screen.getByText('signup form')).toBeTruthy()
    })
})
