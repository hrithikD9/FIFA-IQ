// @vitest-environment jsdom
import React, { useLayoutEffect } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from './AuthContext'
import { useAuth } from './useAuth'
import { supabase } from '../services/supabaseClient'

// A fake auth client with the parts of supabase-js that decide which photo shows:
// the session kept in the browser's storage, and the user on the server. Like the real
// client, getUser() reads the server without saving, refreshSession() saves the
// server's user into the stored session, and regaining focus re-announces the stored
// session (SIGNED_IN). The backend changes the server user directly (admin API).
const BASE = 'http://localhost:54321/storage/v1/object/public/avatars'
const GOOGLE = 'https://lh3.googleusercontent.com/a/photo'
const photo = (v, ext = 'webp') => `${BASE}/u1/avatar.${ext}?v=${v}`

let server // the user as Supabase Auth has it now
let stored // the session saved in the browser
let listeners

const session = (user) => ({ access_token: 'token', refresh_token: 'refresh', user })
const emit = (event, s) => listeners.forEach((fn) => fn(event, s))

/** What the backend does on PATCH /profile and DELETE /profile/avatar. */
const backendSetPhoto = (url) => {
    const meta = { ...server.user_metadata }
    if (url) meta.custom_avatar_url = url
    else delete meta.custom_avatar_url
    server = { ...server, user_metadata: meta }
}

const signIn = (user) => {
    server = user
    stored = session(structuredClone(user))
}

beforeEach(() => {
    vi.clearAllMocks()
    listeners = new Set()
    signIn({ id: 'u1', email: 'fan@example.com', user_metadata: { full_name: 'Leo Fan' }, app_metadata: { provider: 'email', providers: ['email'] } })
    supabase.auth.getSession.mockImplementation(async () => ({ data: { session: stored }, error: null }))
    supabase.auth.getUser.mockImplementation(async () => ({ data: { user: structuredClone(server) }, error: null }))
    supabase.auth.refreshSession.mockImplementation(async () => {
        stored = session(structuredClone(server))
        emit('TOKEN_REFRESHED', stored)
        return { data: { session: stored, user: stored.user }, error: null }
    })
    supabase.auth.onAuthStateChange.mockImplementation((fn) => {
        listeners.add(fn)
        return { data: { subscription: { unsubscribe: () => listeners.delete(fn) } } }
    })
})

let auth
const Probe = ({ onAuth }) => {
    const value = useAuth()
    useLayoutEffect(() => onAuth(value)) // before a test can see the new text
    return <span data-testid="avatar">{value.loading ? 'loading' : value.user?.avatarUrl ?? 'initials'}</span>
}

const mount = () => render(<AuthProvider><Probe onAuth={(value) => { auth = value }} /></AuthProvider>)
const shown = () => screen.getByTestId('avatar').textContent
const focusTab = () => act(() => emit('SIGNED_IN', stored)) // what supabase-js does on visibilitychange
const reload = async (view) => {
    view.unmount()
    const next = mount()
    await waitFor(() => expect(shown()).not.toBe('loading'))
    return next
}

/** The editor: upload to storage, save the link through the backend, then refresh the user. */
const saveNewPhoto = async (url) => {
    backendSetPhoto(url)
    await act(() => auth.refreshUser())
}

describe('profile photo persistence', () => {
    it('keeps an uploaded photo after changing pages and reloading', async () => {
        let view = mount()
        await waitFor(() => expect(shown()).toBe('initials'))

        await saveNewPhoto(photo(1))
        expect(shown()).toBe(photo(1))

        focusTab()
        expect(shown()).toBe(photo(1))

        view = await reload(view)
        expect(shown()).toBe(photo(1))
        focusTab()
        expect(shown()).toBe(photo(1))
        view.unmount()
    })

    it('shows a replaced photo, with its new version, everywhere at once', async () => {
        backendSetPhoto(photo(1))
        stored = session(structuredClone(server))
        let view = mount()
        await waitFor(() => expect(shown()).toBe(photo(1)))

        await saveNewPhoto(photo(2, 'png'))
        expect(shown()).toBe(photo(2, 'png'))
        view = await reload(view)
        expect(shown()).toBe(photo(2, 'png'))
        view.unmount()
    })

    it('falls back after the photo is removed, and stays that way', async () => {
        backendSetPhoto(photo(1))
        stored = session(structuredClone(server))
        let view = mount()
        await waitFor(() => expect(shown()).toBe(photo(1)))

        await saveNewPhoto(null)
        expect(shown()).toBe('initials')
        focusTab()
        view = await reload(view)
        expect(shown()).toBe('initials')
        view.unmount()
    })

    it('shows the uploaded photo, not Google’s, for a Google account', async () => {
        signIn({
            id: 'u1',
            email: 'fan@gmail.com',
            user_metadata: { full_name: 'Leo Fan', avatar_url: GOOGLE },
            app_metadata: { provider: 'google', providers: ['google'] },
        })
        let view = mount()
        await waitFor(() => expect(shown()).toBe(GOOGLE))

        await saveNewPhoto(photo(1))
        view = await reload(view)
        expect(shown()).toBe(photo(1))

        await saveNewPhoto(null)
        view = await reload(view)
        expect(shown()).toBe(GOOGLE) // Google's photo is the fallback
        view.unmount()
    })

    it('shows the uploaded photo for a GitHub account, and initials after removing it', async () => {
        // The shape Supabase gives a GitHub sign-in. GitHub's own photo is not used (only
        // Google's is trusted as a fallback), so without an upload the initials show.
        signIn({
            id: 'u1',
            email: 'fan@users.noreply.github.com',
            user_metadata: { full_name: 'Leo Fan', user_name: 'leofan', avatar_url: 'https://avatars.githubusercontent.com/u/123?v=4' },
            app_metadata: { provider: 'github', providers: ['github'] },
        })
        let view = mount()
        await waitFor(() => expect(shown()).toBe('initials'))

        await saveNewPhoto(photo(1))
        expect(shown()).toBe(photo(1))
        focusTab()
        view = await reload(view)
        expect(shown()).toBe(photo(1))

        await saveNewPhoto(photo(2, 'png'))
        view = await reload(view)
        expect(shown()).toBe(photo(2, 'png'))

        await saveNewPhoto(null)
        expect(shown()).toBe('initials')
        focusTab()
        view = await reload(view)
        expect(shown()).toBe('initials')
        view.unmount()
    })

    it('picks up a photo changed on another device when the app loads', async () => {
        const view = mount()
        await waitFor(() => expect(shown()).toBe('initials'))
        view.unmount()

        backendSetPhoto(photo(9)) // saved from a phone; this browser's stored session is older
        const next = mount()
        await waitFor(() => expect(shown()).toBe(photo(9)))
        expect(stored.user.user_metadata.custom_avatar_url).toBe(photo(9)) // the stored copy is updated too
        focusTab()
        expect(shown()).toBe(photo(9))
        next.unmount()
    })

    it('does not refresh the session on load when nothing changed', async () => {
        const view = mount()
        await waitFor(() => expect(supabase.auth.getUser).toHaveBeenCalled())
        expect(supabase.auth.refreshSession).not.toHaveBeenCalled()
        view.unmount()
    })
})

describe('confirmation emails', () => {
    it('shows La Liga for a club saved with football-data’s own name for it, and leaves what is saved alone', async () => {
        const club = { id: 81, name: 'FC Barcelona', league: 'Primera Division' }
        signIn({ ...server, user_metadata: { favorites: { club, national_team: { id: 760, name: 'Spain' } } } })
        let seen
        render(
            <AuthProvider>
                <Probe onAuth={(value) => void (seen = value)} />
            </AuthProvider>,
        )
        await waitFor(() => expect(seen.user?.favoriteClub).toEqual({ ...club, league: 'La Liga' }))
        expect(seen.user.favorites.club).toEqual(club)
    })

    it('asks Supabase for a new sign-up link that comes back to /login', async () => {
        const view = mount()
        await waitFor(() => expect(shown()).not.toBe('loading'))
        expect(await auth.resendConfirmation('fan@example.com')).toEqual({ error: null })
        expect(supabase.auth.resend).toHaveBeenCalledWith({
            type: 'signup',
            email: 'fan@example.com',
            options: { emailRedirectTo: `${window.location.origin}/login` },
        })
        view.unmount()
    })

    it('returns the error when Supabase refuses', async () => {
        const refusal = { code: 'over_email_send_rate_limit', status: 429, message: 'email rate limit exceeded' }
        supabase.auth.resend.mockResolvedValueOnce({ data: {}, error: refusal })
        const view = mount()
        await waitFor(() => expect(shown()).not.toBe('loading'))
        expect(await auth.resendConfirmation('fan@example.com')).toEqual({ error: refusal })
        view.unmount()
    })
})

describe('who is an admin', () => {
    it.each([
        ['app_metadata, set by the server', { app_metadata: { role: 'admin' }, user_metadata: {} }, true],
        ['not user_metadata, which users can change', { app_metadata: {}, user_metadata: { role: 'admin', is_admin: true } }, false],
        ['not a moderator', { app_metadata: { role: 'moderator' }, user_metadata: {} }, false],
    ])('%s', async (_, meta, admin) => {
        signIn({ id: 'u1', email: 'fan@example.com', ...meta })
        mount()
        await waitFor(() => expect(shown()).not.toBe('loading'))
        expect(auth.user.isAdmin).toBe(admin)
        expect(auth.user.needsOnboarding).toBe(!admin)
    })
})
