// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/ToastContext'
import { AuthContextObject } from '../context/useAuth'
import { FollowsContextObject } from '../context/useFollows'
import PersonalSettings from './PersonalSettings'
import { updateMyClub } from '../services/commentsApi'
import { deleteAccount, fetchProfile, fetchRole, removeAvatar, updateProfile, uploadAvatar } from '../services/profileApi'
import { PUBLIC_PROFILE } from '../utils/profile'
import { asked, confirm, render } from '../test/confirm'

vi.mock('../components/tour/PageTour', () => ({ default: () => null })) // tested on its own
vi.mock('../services/profileApi', () => ({
    fetchProfile: vi.fn(),
    fetchRole: vi.fn(),
    updateProfile: vi.fn(),
    removeAvatar: vi.fn(),
    deleteAccount: vi.fn(),
    uploadAvatar: vi.fn(),
}))

vi.mock('../services/commentsApi', () => ({ updateMyClub: vi.fn() }))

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

const PROFILE = { full_name: 'Leo Fan', bio: null, leaderboard_name: null, show_on_leaderboard: true, leaderboard_shown_as: 'Leo Fan', leaderboard_fallback: 'Leo Fan', custom_avatar_url: null, avatar_url: null }
const OWN_PHOTO = 'http://localhost:54321/storage/v1/object/public/avatars/u1/avatar.webp?v=1'

const renderAt = (path, user = makeUser()) => {
    auth = {
        user,
        supabase: { auth: { getUser: vi.fn().mockResolvedValue({ data: { user } }), updateUser: vi.fn().mockResolvedValue({ error: null }) } },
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
                            <Route path="/" element={<p>home page</p>} />
                            <Route path="/dashboard" element={<p>dashboard page</p>} />
                        </Routes>
                    </MemoryRouter>
                </FollowsContextObject.Provider>
            </AuthContextObject.Provider>
        </ToastProvider>,
    )
}

beforeEach(() => {
    vi.clearAllMocks()
    fetchProfile.mockResolvedValue(PROFILE)
    fetchRole.mockResolvedValue({ role: 'user', can_moderate: false })
    updateProfile.mockImplementation(async (changes) => ({ ...PROFILE, ...changes }))
    removeAvatar.mockResolvedValue({ ...PROFILE })
    deleteAccount.mockResolvedValue({ deleted: true })
    uploadAvatar.mockResolvedValue(OWN_PHOTO)
    updateMyClub.mockResolvedValue(null)
})

describe('Profile page', () => {
    it('shows the account and saves the name and bio through the server', async () => {
        renderAt('/profile')
        expect(screen.getByRole('heading', { name: 'Leo Fan' })).toBeTruthy()
        expect(screen.getByText(/Member since November 2026/)).toBeTruthy()

        const name = await screen.findByLabelText('Display name')
        await userEvent.clear(name)
        await userEvent.type(name, 'Leo Messi Fan')
        await userEvent.type(screen.getByLabelText(/Bio/), 'Culer since 1999')
        await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
        expect(updateProfile).toHaveBeenCalledWith({ full_name: 'Leo Messi Fan', bio: 'Culer since 1999' })
        expect(auth.refreshUser).toHaveBeenCalled()
        expect(await screen.findByText('Your details were saved.')).toBeTruthy()
    })

    it('checks the name and bio before saving', async () => {
        renderAt('/profile')
        const name = await screen.findByLabelText('Display name')
        await userEvent.clear(name)
        await userEvent.type(name, 'L')
        expect(screen.getByText('Display name must be 2–60 characters.')).toBeTruthy()
        expect(screen.getByRole('button', { name: 'Save changes' }).disabled).toBe(true)

        await userEvent.type(name, 'eo')
        fireEvent.change(screen.getByLabelText(/Bio/), { target: { value: 'x'.repeat(161) } })
        expect(screen.getByText('Bio must be at most 160 characters.')).toBeTruthy()
        expect(screen.getByText('161/160')).toBeTruthy()
        expect(screen.getByRole('button', { name: 'Save changes' }).disabled).toBe(true)
        expect(updateProfile).not.toHaveBeenCalled()
    })

    it('refuses photos of the wrong type or over 5 MB', async () => {
        renderAt('/profile')
        const picker = await screen.findByLabelText('Choose a profile photo')
        fireEvent.change(picker, { target: { files: [new File(['<svg/>'], 'a.svg', { type: 'image/svg+xml' })] } })
        expect(screen.getByText('Use a JPEG, PNG or WebP photo.')).toBeTruthy()
        fireEvent.change(picker, { target: { files: [new File(['gif'], 'a.gif', { type: 'image/gif' })] } })
        expect(screen.getByText('Use a JPEG, PNG or WebP photo.')).toBeTruthy()
        const big = new File(['x'], 'big.jpg', { type: 'image/jpeg' })
        Object.defineProperty(big, 'size', { value: 5 * 1024 * 1024 + 1 })
        fireEvent.change(picker, { target: { files: [big] } })
        expect(screen.getByText('That photo is over 5 MB. Choose a smaller one.')).toBeTruthy()
        expect(uploadAvatar).not.toHaveBeenCalled()
    })

    it('crops, uploads as a 512×512 WebP and saves the link', async () => {
        const drawn = []
        URL.createObjectURL = vi.fn(() => 'blob:photo') // jsdom has neither
        URL.revokeObjectURL = vi.fn()
        vi.stubGlobal('Image', class {
            naturalWidth = 1200
            naturalHeight = 800
            set src(value) {
                this._src = value
                setTimeout(() => this.onload())
            }
        })
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: (...args) => drawn.push(args) })
        vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (cb, type) {
            drawn.push(['size', this.width, this.height, type])
            cb(new Blob(['webp'], { type: 'image/webp' }))
        })
        renderAt('/profile')
        fireEvent.change(await screen.findByLabelText('Choose a profile photo'), {
            target: { files: [new File(['jpg'], 'me.jpg', { type: 'image/jpeg' })] },
        })
        await screen.findByRole('img', { name: /Photo crop/ })
        await userEvent.click(screen.getByRole('button', { name: 'Save photo' }))

        await waitFor(() => expect(updateProfile).toHaveBeenCalledWith({ custom_avatar_url: OWN_PHOTO }))
        expect(uploadAvatar.mock.calls[0][0]).toMatchObject({ userId: 'u1' })
        expect(drawn.at(-1)).toEqual(['size', 512, 512, 'image/webp'])
        expect(drawn[0].slice(1, 5)).toEqual([200, 0, 800, 800]) // centred square of the 1200×800 photo
        expect(auth.refreshUser).toHaveBeenCalled()
        expect(await screen.findByText('Your new photo shows across FIFA-IQ.')).toBeTruthy()
        vi.restoreAllMocks()
        delete URL.createObjectURL
        delete URL.revokeObjectURL
    })

    it('removes an uploaded photo', async () => {
        renderAt('/profile', makeUser({ customAvatarUrl: OWN_PHOTO, avatarUrl: OWN_PHOTO }))
        await userEvent.click(await screen.findByRole('button', { name: 'Remove photo' }))
        expect(removeAvatar).toHaveBeenCalled()
        expect(auth.refreshUser).toHaveBeenCalled()
        expect(await screen.findByText('Your initials show instead.')).toBeTruthy()
    })

    it('hides you from the public leaderboard', async () => {
        renderAt('/profile?tab=league')
        expect(await screen.findByText('Your leaderboard name and photo are visible to other signed-in users.')).toBeTruthy()
        expect(screen.getByText('Leo Fan', { selector: 'span' })).toBeTruthy() // the preview
        await userEvent.click(screen.getByRole('switch', { name: 'Show me on the public leaderboard' }))
        expect(screen.getByText('Anonymous fan', { selector: 'span' })).toBeTruthy()
        await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
        expect(updateProfile).toHaveBeenCalledWith({ show_on_leaderboard: false })
    })

    it('checks the public leaderboard name', async () => {
        renderAt('/profile?tab=league')
        await userEvent.type(await screen.findByLabelText('Public leaderboard name'), 'L')
        expect(screen.getByText('Leaderboard name must be 2–30 characters.')).toBeTruthy()
        await userEvent.type(screen.getByLabelText('Public leaderboard name'), 'eoF')
        await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
        expect(updateProfile).toHaveBeenCalledWith({ leaderboard_name: 'LeoF' })
    })

    it('shows the name others really see, from the server', async () => {
        fetchProfile.mockResolvedValue({ ...PROFILE, leaderboard_name: 'Rude', leaderboard_shown_as: 'Fan u1', leaderboard_fallback: 'Fan u1' })
        renderAt('/profile?tab=league')
        const name = await screen.findByLabelText('Public leaderboard name')
        const preview = () => screen.getByText(/^Others see you as/).textContent
        expect(name.value).toBe('Rude')
        expect(preview()).toBe('Others see you as Fan u1')
        await userEvent.clear(name)
        expect(preview()).toBe('Others see you as Fan u1')
        await userEvent.type(name, 'LeoF')
        expect(preview()).toBe('Others see you as LeoF')
    })

    it('says that the profile is public, and that another leaderboard name isn’t linked to it', async () => {
        renderAt('/profile', { ...makeUser(), avatarUrl: 'https://p/leo.webp' })
        expect(await screen.findByText(PUBLIC_PROFILE)).toBeTruthy()
        await userEvent.click(screen.getByRole('radio', { name: 'League' }))
        const photo = () => screen.getByText(/^Others see you as/).previousSibling.querySelector('img')
        expect(photo().getAttribute('src')).toBe('https://p/leo.webp')
        expect(screen.getByText('Your leaderboard name and photo are visible to other signed-in users.')).toBeTruthy()
        await userEvent.type(screen.getByLabelText('Public leaderboard name'), 'LF')
        expect(photo()).toBeNull()
        expect(screen.getByText(/your row has no photo and isn’t linked to your profile/)).toBeTruthy()
        await userEvent.click(screen.getByRole('switch', { name: 'Show me on the public leaderboard' }))
        expect(photo()).toBeNull()
    })

    it('says why a leaderboard name was refused, and keeps it in the box', async () => {
        const reason = "That leaderboard name isn't allowed. Please choose another."
        updateProfile.mockRejectedValueOnce(new Error(reason))
        renderAt('/profile?tab=league')
        await userEvent.type(await screen.findByLabelText('Public leaderboard name'), 'Rude')
        await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
        expect(await screen.findByText(reason)).toBeTruthy()
        expect(screen.getByLabelText('Public leaderboard name').value).toBe('Rude')
    })

    it('warns before leaving a section with unsaved changes', async () => {
        confirm.mockReturnValue(false)
        renderAt('/profile')
        await userEvent.type(await screen.findByLabelText('Display name'), 'x')
        await userEvent.click(screen.getByRole('radio', { name: 'League' }))
        expect(confirm).toHaveBeenCalledWith('Leave without saving? You have unsaved changes.')
        expect(asked.at(-1)).toMatchObject({ action: 'Leave without saving', danger: true })
        expect(screen.getByLabelText('Display name')).toBeTruthy() // stayed

        confirm.mockReturnValue(true)
        await userEvent.click(screen.getByRole('radio', { name: 'League' }))
        expect(await screen.findByLabelText('Public leaderboard name')).toBeTruthy()
    })

    it('deletes the account only after DELETE is typed', async () => {
        renderAt('/profile?tab=danger')
        const button = screen.getByRole('button', { name: 'Delete my account' })
        expect(button.disabled).toBe(true)
        await userEvent.type(screen.getByLabelText('Type DELETE to confirm'), 'delete')
        expect(button.disabled).toBe(true)
        await userEvent.clear(screen.getByLabelText('Type DELETE to confirm'))
        await userEvent.type(screen.getByLabelText('Type DELETE to confirm'), 'DELETE')
        await userEvent.click(button)
        expect(deleteAccount).toHaveBeenCalled()
        expect(auth.signOut).toHaveBeenCalled()
        expect(await screen.findByText('home page')).toBeTruthy()
    })

    it('does not offer deletion to admins', () => {
        renderAt('/profile?tab=danger', makeUser({ isAdmin: true }))
        expect(screen.getByText(/Admin accounts can’t be deleted here/)).toBeTruthy()
        expect(screen.queryByRole('button', { name: 'Delete my account' })).toBeNull()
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

    const change = async (at, team, save) => {
        renderAt('/profile?tab=favourites')
        await userEvent.click(screen.getAllByRole('button', { name: /change/i })[at])
        await userEvent.click(await screen.findByRole('radio', { name: team }))
        await userEvent.click(screen.getByRole('button', { name: save }))
    }

    it('says that the club shows on comments, and puts a new one on the earlier ones once it is saved', async () => {
        let saved
        renderAt('/profile?tab=favourites')
        auth.supabase.auth.updateUser.mockReturnValue(new Promise((resolve) => (saved = resolve)))
        expect(screen.getByText(/Your club’s logo shows next to your name on your match comments\./)).toBeTruthy()
        await userEvent.click(screen.getAllByRole('button', { name: /change/i })[0])
        await userEvent.click(await screen.findByRole('radio', { name: /arsenal/i }))
        await userEvent.click(screen.getByRole('button', { name: /save club/i }))
        expect(updateMyClub).not.toHaveBeenCalled()
        saved({ error: null })
        expect(await screen.findByText('Arsenal FC is now your club.')).toBeTruthy()
        expect(updateMyClub).toHaveBeenCalledTimes(1)
    })

    it('saves the club also when the earlier comments can’t be updated, or take long', async () => {
        updateMyClub.mockRejectedValueOnce(new Error('down')).mockReturnValueOnce(new Promise(() => {}))
        await change(0, /arsenal/i, /save club/i)
        expect(await screen.findByText('Arsenal FC is now your club.')).toBeTruthy()
        expect(screen.queryByRole('alert')).toBeNull()
        cleanup()
        await change(0, /arsenal/i, /save club/i)
        expect(await screen.findByText('Arsenal FC is now your club.')).toBeTruthy()
        expect(updateMyClub).toHaveBeenCalledTimes(2)
    })

    it('leaves comments alone when the club wasn’t saved, and for a new national team', async () => {
        await change(1, /argentina/i, /save national team/i)
        expect(await screen.findByText('Argentina is now your national team.')).toBeTruthy()
        cleanup()
        renderAt('/profile?tab=favourites')
        auth.supabase.auth.updateUser.mockResolvedValue({ error: new Error('No connection') })
        await userEvent.click(screen.getAllByRole('button', { name: /change/i })[0])
        await userEvent.click(await screen.findByRole('radio', { name: /arsenal/i }))
        await userEvent.click(screen.getByRole('button', { name: /save club/i }))
        expect(await screen.findByText('No connection')).toBeTruthy()
        expect(updateMyClub).not.toHaveBeenCalled()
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

    it('Replay tours makes every page tour unseen again and opens the dashboard', async () => {
        const seen = { round: 1, all: true }
        renderAt('/profile', makeUser({ user_metadata: { onboarding_tours: seen } }))
        await userEvent.click(await screen.findByRole('button', { name: 'Replay tours' }))
        expect(await screen.findByText('dashboard page')).toBeTruthy()
        await waitFor(() => expect(auth.supabase.auth.updateUser).toHaveBeenCalledWith({ data: { onboarding_tours: { round: 2 } } }))
    })

    it.each([
        ['Moderator', { role: 'moderator', can_moderate: true }, false],
        ['Member', { role: 'user', can_moderate: false }, false],
        ['Admin', { role: 'admin', can_moderate: true }, true],
    ])('says %s beside the name, from the role', async (label, role, isAdmin) => {
        fetchRole.mockResolvedValue(role)
        renderAt('/profile', makeUser({ isAdmin }))
        expect(await screen.findByText(label, { exact: true })).toBeTruthy()
        for (const other of ['Admin', 'Moderator', 'Member'].filter((l) => l !== label)) expect(screen.queryByText(other, { exact: true })).toBeNull()
    })

    it('says Member when the role can’t be loaded', async () => {
        fetchRole.mockRejectedValue(new Error('Busy'))
        renderAt('/profile')
        await screen.findByLabelText('Display name')
        expect(screen.getByText('Member', { exact: true })).toBeTruthy()
    })

    it('has no Replay tours button for admins, who have no tours', async () => {
        renderAt('/profile', makeUser({ isAdmin: true }))
        expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy()
        expect(screen.queryByRole('button', { name: /replay tour/i })).toBeNull()
    })

    it.each(['/profile', '/profile?tab=danger'])('has the Privacy policy and the Terms at the bottom (%s)', (path) => {
        renderAt(path)
        expect(screen.getByRole('link', { name: 'Privacy policy' }).getAttribute('href')).toBe('/privacy')
        expect(screen.getByRole('link', { name: 'Terms' }).getAttribute('href')).toBe('/terms')
    })
})
