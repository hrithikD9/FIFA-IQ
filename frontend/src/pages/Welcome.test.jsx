// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AppShell from '../components/shell/AppShell'
import { AuthContextObject } from '../context/useAuth'
import Welcome from './Welcome'
import { fetchWeeklyEmail, saveWeeklyEmail } from '../services/notificationsApi'
import { PUBLIC_PROFILE } from '../utils/profile'

vi.mock('../services/publicApi', () => ({
    fetchModelSummary: vi.fn(() => new Promise(() => {})),
    fetchStatus: vi.fn(async () => ({ demo: false })),
}))
vi.mock('../services/notificationsApi', () => ({
    fetchNotifications: vi.fn(async () => ({ notifications: [], unread: 0 })),
    fetchNotificationPrefs: vi.fn(async () => ({ prefs: {} })),
    fetchWeeklyEmail: vi.fn(async () => ({ available: false, ask: false, frequency: 'off' })),
    saveWeeklyEmail: vi.fn(async () => ({})),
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

    describe('the email about the club', () => {
        const order = []
        const updateUser = vi.fn(async () => (order.push('profile'), { error: null }))
        const refreshUser = vi.fn(async () => order.push('refresh'))
        beforeEach(() => {
            order.length = 0
            saveWeeklyEmail.mockReset().mockImplementation(async (frequency) => (order.push(frequency), { frequency }))
            fetchWeeklyEmail.mockResolvedValue({ available: true, ask: true, frequency: 'off' })
        })
        const toLastStep = async () => {
            renderAt('/welcome', { user: googleUser, supabase: { auth: { updateUser } }, refreshUser })
            for (const team of [null, /arsenal/i, /argentina/i]) {
                if (team) await userEvent.click(await screen.findByRole('radio', { name: team }))
                expect(screen.queryByRole('checkbox')).toBeNull()
                await userEvent.click(screen.getByRole('button', { name: /continue/i }))
            }
            return screen.findByRole('button', { name: /skip and finish/i })
        }

        it('is a box that isn’t ticked; left like that it is a no, and that is saved', async () => {
            const finish = await toLastStep()
            expect(screen.getByRole('checkbox', { name: /Email me my club’s week/ }).checked).toBe(false)
            await userEvent.click(finish)
            expect(saveWeeklyEmail.mock.calls).toEqual([['off', 'welcome']])
            expect(order).toEqual(['profile', 'off', 'refresh'])
        })

        it('ticked it is a yes', async () => {
            const finish = await toLastStep()
            await userEvent.click(screen.getByRole('checkbox'))
            await userEvent.click(finish)
            expect(saveWeeklyEmail.mock.calls).toEqual([['weekly', 'welcome']])
        })

        it('if it can’t be saved, they get in all the same', async () => {
            saveWeeklyEmail.mockRejectedValue(new Error('down'))
            await userEvent.click(await toLastStep())
            expect(refreshUser).toHaveBeenCalled()
            expect(screen.queryByRole('alert')).toBeNull()
        })

        it.each([
            ['switched off', async () => ({ available: false, ask: false, frequency: 'off' })],
            ['asked before', async () => ({ available: true, ask: false, frequency: 'off' })],
            ['the server doesn’t answer', async () => Promise.reject(new Error('down'))],
        ])('%s: no box, and nothing is saved', async (_, answer) => {
            fetchWeeklyEmail.mockImplementation(answer)
            const finish = await toLastStep()
            expect(screen.queryByRole('checkbox')).toBeNull()
            await userEvent.click(finish)
            expect(refreshUser).toHaveBeenCalled()
            expect(saveWeeklyEmail).not.toHaveBeenCalled()
        })
    })
})
