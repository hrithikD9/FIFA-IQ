// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContextObject } from '../context/useAuth'
import { fetchRole } from '../services/profileApi'
import AdminGuard from './AdminGuard'
import GuestRoute from './GuestRoute'
import ModeratorGuard from './ModeratorGuard'
import ProtectedRoute from './ProtectedRoute'

vi.mock('../services/profileApi', () => ({ fetchRole: vi.fn() }))

const ADMIN = { id: 'admin', isAdmin: true }
const MODERATOR = { id: 'moderator', isAdmin: false }
const FAN = { id: 'fan', isAdmin: false }
let current
beforeEach(() => fetchRole.mockImplementation(async () => ({ can_moderate: current !== FAN })))

const Dashboard = () => <p>dashboard {useLocation().state?.message}</p>
const App = ({ user }) => (
    <AuthContextObject.Provider value={{ user, isAuthenticated: Boolean(user), loading: false }}>
        <Routes>
            <Route path="/login" element={<GuestRoute><p>login form</p></GuestRoute>} />
            <Route element={<ProtectedRoute />}>
                <Route path="/admin" element={<AdminGuard><p>admin page</p></AdminGuard>} />
                <Route path="/moderation" element={<ModeratorGuard><p>moderation page</p></ModeratorGuard>} />
                <Route path="/dashboard" element={<Dashboard />} />
                <Route path="/fixtures" element={<p>fixtures page</p>} />
            </Route>
        </Routes>
    </AuthContextObject.Provider>
)
/** Opens `path`; the returned function changes who is signed in (null: nobody). */
const openAt = (path, user) => {
    current = user
    const page = (who) => <MemoryRouter initialEntries={[path]}><App user={who} /></MemoryRouter>
    const view = render(page(user))
    return (next) => {
        current = next
        view.rerender(page(next))
    }
}

describe('the next person after someone has signed out', () => {
    it.each([
        ['/admin', ADMIN, 'admin page', FAN, 'dashboard'],
        ['/moderation', MODERATOR, 'moderation page', FAN, 'dashboard'],
        ['/moderation', ADMIN, 'moderation page', FAN, 'dashboard'],
        ['/admin', ADMIN, 'admin page', ADMIN, 'admin page'],
        ['/moderation', MODERATOR, 'moderation page', ADMIN, 'admin page'],
    ])('on %s lands on their own start page', async (path, first, page, second, home) => {
        const signIn = openAt(path, first)
        await screen.findByText(page)
        signIn(null)
        await screen.findByText('login form')
        signIn(second)
        await screen.findByText(home)
        expect(screen.queryByText(/Access Denied/)).toBeNull()
    })

    it('on another page comes back to it, as before', async () => {
        const signIn = openAt('/fixtures', ADMIN)
        signIn(null)
        await screen.findByText('login form')
        signIn(FAN)
        await screen.findByText('fixtures page')
    })
})

describe('without the right', () => {
    it.each([
        ['/admin', 'dashboard Access Denied: Admin privileges required.'],
        ['/moderation', 'dashboard Access Denied: Moderator privileges required.'],
    ])('opening %s signed in still says so', async (path, words) => {
        openAt(path, FAN)
        await screen.findByText(words)
    })

    it('so does signing in after opening the address signed out', async () => {
        const signIn = openAt('/admin', null)
        await screen.findByText('login form')
        signIn(FAN)
        await screen.findByText('dashboard Access Denied: Admin privileges required.')
    })
})
