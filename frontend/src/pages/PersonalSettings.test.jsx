// @vitest-environment jsdom
import React from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/ToastContext'
import { AuthContextObject } from '../context/useAuth'
import { FollowsContextObject } from '../context/useFollows'
import PersonalSettings from './PersonalSettings'

vi.mock('../services/teamApi', () => ({
    fetchTeams: vi.fn(async () => [
        { id: 81, name: 'FC Barcelona', short_name: 'Barça', tla: 'FCB', league: 'Primera Division', logo_url: 'https://c/81.png' },
        { id: 57, name: 'Arsenal FC', short_name: 'Arsenal', tla: 'ARS', league: 'Premier League', logo_url: 'https://c/57.png' },
        { id: 760, name: 'Spain', short_name: 'Spain', tla: 'ESP', league: 'International', flag_url: 'https://c/760.svg' },
        { id: 762, name: 'Argentina', short_name: 'Argentina', tla: 'ARG', league: 'International', flag_url: 'https://c/762.svg' },
    ]),
}))

const favorites = {
    club: { id: 81, name: 'FC Barcelona', short_name: 'Barça', crest: 'https://c/81.png', league: 'Primera Division' },
    national_team: { id: 760, name: 'Spain', crest: 'https://c/760.svg' },
    players: [{ id: 7, name: 'Lamine Yamal', team_id: 81 }],
}

const makeUser = (extra = {}) => ({
    id: 'u1',
    email: 'fan@example.com',
    fullName: 'Leo Fan',
    firstName: 'Leo',
    provider: 'email',
    createdAt: '2026-11-20T10:00:00Z',
    user_metadata: { full_name: 'Leo Fan', favorites },
    favorites,
    favoriteClub: favorites.club,
    favoriteNation: favorites.national_team,
    isAdmin: false,
    ...extra,
})

let auth
let follows

const renderAt = (path, user = makeUser()) => {
    auth = {
        user,
        supabase: { auth: { updateUser: vi.fn().mockResolvedValue({ error: null }) } },
        refreshUser: vi.fn(),
        signOut: vi.fn().mockResolvedValue(undefined),
    }
    follows = { status: 'ready', follows: [], isFollowing: () => false, isPending: () => false, toggle: vi.fn(), ensure: vi.fn(), reload: vi.fn() }
    return render(
        <ToastProvider>
            <AuthContextObject.Provider value={auth}>
                <FollowsContextObject.Provider value={follows}>
                    <MemoryRouter initialEntries={[path]}>
                        <Routes>
                            <Route path="/profile" element={<PersonalSettings />} />
                            <Route path="/login" element={<p>login page</p>} />
                        </Routes>
                    </MemoryRouter>
                </FollowsContextObject.Provider>
            </AuthContextObject.Provider>
        </ToastProvider>,
    )
}

beforeEach(() => vi.clearAllMocks())

describe('Profile page', () => {
    it('shows the account and saves profile details', async () => {
        renderAt('/profile')
        expect(screen.getByRole('heading', { name: 'Leo Fan' })).toBeTruthy()
        expect(screen.getByText(/Member since November 2026/)).toBeTruthy()

        const name = screen.getByLabelText('Full name')
        await userEvent.clear(name)
        await userEvent.type(name, 'Leo Messi Fan')
        await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
        expect(auth.supabase.auth.updateUser).toHaveBeenCalledWith({ data: { full_name: 'Leo Messi Fan', avatar_url: null } })
        expect(auth.refreshUser).toHaveBeenCalled()
    })

    it('changes the favourite club, keeps the other favourites and follows the new club', async () => {
        renderAt('/profile?tab=favourites')
        await userEvent.click(screen.getAllByRole('button', { name: /change/i })[0])
        await userEvent.click(await screen.findByRole('radio', { name: /arsenal/i }))
        await userEvent.click(screen.getByRole('button', { name: /save club/i }))

        await waitFor(() => expect(follows.ensure).toHaveBeenCalled())
        const data = auth.supabase.auth.updateUser.mock.calls[0][0].data
        expect(data.favorites.club).toMatchObject({ id: 57, name: 'Arsenal FC', league: 'Premier League', crest: 'https://c/57.png' })
        expect(data.favorites.national_team).toEqual(favorites.national_team)
        expect(data.favorites.players).toEqual(favorites.players)
        expect(follows.ensure).toHaveBeenCalledWith({
            entity_type: 'club',
            entity_id: 57,
            name: 'Arsenal FC',
            crest: 'https://c/57.png',
            meta: { league: 'Premier League' },
        })
        expect(await screen.findByText('Arsenal FC is now your club.')).toBeTruthy()
    })

    it('can cancel changing the national team', async () => {
        renderAt('/profile?tab=favourites')
        await userEvent.click(screen.getAllByRole('button', { name: /change/i })[1])
        await userEvent.click(await screen.findByRole('radio', { name: /argentina/i }))
        await userEvent.click(screen.getByRole('button', { name: /cancel/i }))
        expect(auth.supabase.auth.updateUser).not.toHaveBeenCalled()
        expect(screen.getAllByRole('button', { name: /change/i })).toHaveLength(2) // back to both favourite cards
    })

    it('uses the sign-up password rules', async () => {
        renderAt('/profile?tab=security')
        const submit = screen.getByRole('button', { name: 'Update password' })
        await userEvent.type(screen.getByLabelText('New password'), 'weakpass')
        await userEvent.type(screen.getByLabelText('Confirm new password'), 'weakpass')
        expect(submit.disabled).toBe(true)

        await userEvent.clear(screen.getByLabelText('New password'))
        await userEvent.clear(screen.getByLabelText('Confirm new password'))
        await userEvent.type(screen.getByLabelText('New password'), 'Str0ng!Pass')
        await userEvent.type(screen.getByLabelText('Confirm new password'), 'Str0ng!Pass')
        await userEvent.click(submit)
        expect(auth.supabase.auth.updateUser).toHaveBeenCalledWith({ password: 'Str0ng!Pass' })
    })

    it('lets Google accounts add a password and sign out everywhere', async () => {
        renderAt('/profile?tab=security', makeUser({ provider: 'google' }))
        expect(screen.getByRole('heading', { name: 'Set a password' })).toBeTruthy()
        await userEvent.click(screen.getByRole('button', { name: /sign out of all devices/i }))
        expect(auth.signOut).toHaveBeenCalledWith({ scope: 'global' })
        expect(await screen.findByText('login page')).toBeTruthy()
    })
})
