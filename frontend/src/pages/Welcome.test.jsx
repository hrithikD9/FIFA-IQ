// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import AppShell from '../components/shell/AppShell'
import { AuthContextObject } from '../context/useAuth'
import Welcome from './Welcome'
import { PUBLIC_PROFILE } from '../utils/profile'

vi.mock('../services/publicApi', () => ({
    fetchModelSummary: vi.fn(() => new Promise(() => {})),
    fetchStatus: vi.fn(async () => ({ demo: false })),
}))
vi.mock('../services/notificationsApi', () => ({
    fetchNotifications: vi.fn(async () => ({ notifications: [], unread: 0 })),
    fetchNotificationPrefs: vi.fn(async () => ({ prefs: {} })),
}))
vi.mock('../services/profileApi', () => ({ fetchRole: vi.fn(async () => ({ role: 'user', can_moderate: false })) }))
vi.mock('../services/followsApi', () => ({ fetchFollows: vi.fn(async () => ({ follows: [] })) }))
vi.mock('../services/footballApi', () => ({ fetchLiveMatches: vi.fn(async () => ({ matches: [] })) }))
vi.mock('../services/teamApi', () => ({
    fetchTeams: vi.fn(async () => [
        { id: 81, name: 'FC Barcelona', short_name: 'Barça', tla: 'FCB', league: 'Primera Division', logo_url: 'https://c/81.png' },
        { id: 57, name: 'Arsenal FC', short_name: 'Arsenal', tla: 'ARS', league: 'Premier League', logo_url: 'https://c/57.png' },
        { id: 762, name: 'Argentina', short_name: 'Argentina', tla: 'ARG', league: 'International', flag_url: 'https://c/762.png' },
    ]),
    fetchCatalogSquad: vi.fn(async () => []),
}))

const googleUser = {
    email: 'fan@gmail.com',
    fullName: 'Lionel Fan',
    avatarUrl: 'https://lh3.googleusercontent.com/a/photo',
    app_metadata: { provider: 'google' },
    user_metadata: {},
    isAdmin: false,
    needsOnboarding: true,
}

const renderAt = (path, auth) =>
    render(
        <AuthContextObject.Provider value={{ signOut: vi.fn(), refreshUser: vi.fn(), ...auth }}>
            <MemoryRouter initialEntries={[path]}>
                <Routes>
                    <Route path="/welcome" element={<Welcome />} />
                    <Route element={<AppShell />}>
                        <Route path="/dashboard" element={<p>dashboard page</p>} />
                        <Route path="/admin" element={<p>admin page</p>} />
                    </Route>
                </Routes>
            </MemoryRouter>
        </AuthContextObject.Provider>,
    )

describe('Profile completion', () => {
    it('says on the first step that the profile is public', async () => {
        renderAt('/welcome')
        expect(await screen.findByText(PUBLIC_PROFILE)).toBeTruthy()
    })

    it('sends users without favourites from the app to /welcome, prefilled from Google', async () => {
        renderAt('/dashboard', { user: googleUser })
        expect(await screen.findByText('Complete your profile')).toBeTruthy()
        expect(screen.getByLabelText('Full name').value).toBe('Lionel Fan')
        expect(screen.getByText('Signed in with Google')).toBeTruthy()
        expect(screen.queryByLabelText(/password/i)).toBeNull() // no password for Google accounts
    })

    it('does not send admins to /welcome', () => {
        renderAt('/admin', { user: { ...googleUser, isAdmin: true, needsOnboarding: false } })
        expect(screen.getByText('admin page')).toBeTruthy()
    })

    it('skips straight to the dashboard when the profile is complete', () => {
        renderAt('/welcome', { user: { ...googleUser, needsOnboarding: false } })
        expect(screen.getByText('dashboard page')).toBeTruthy()
    })

    it('saves name and favourites, then continues to the app', async () => {
        const updateUser = vi.fn().mockResolvedValue({ error: null })
        const refreshUser = vi.fn()
        renderAt('/welcome', { user: googleUser, supabase: { auth: { updateUser } }, refreshUser })

        await userEvent.clear(screen.getByLabelText('Full name'))
        await userEvent.type(screen.getByLabelText('Full name'), 'Leo Fan')
        await userEvent.click(screen.getByRole('button', { name: /continue/i }))
        await userEvent.click(await screen.findByRole('radio', { name: /arsenal/i }))
        await userEvent.click(screen.getByRole('button', { name: /continue/i }))
        await userEvent.click(screen.getByRole('radio', { name: /argentina/i }))
        await userEvent.click(screen.getByRole('button', { name: /continue/i }))
        await userEvent.click(await screen.findByRole('button', { name: /skip and finish/i }))

        const data = updateUser.mock.calls[0][0].data
        expect(data.full_name).toBe('Leo Fan')
        expect(data.favorites.club).toMatchObject({ id: 57, name: 'Arsenal FC', league: 'Premier League' })
        expect(data.favorites.national_team).toMatchObject({ id: 762, name: 'Argentina' })
        expect(data.onboarding_completed).toBe(true)
        expect(refreshUser).toHaveBeenCalled()
    })
})
