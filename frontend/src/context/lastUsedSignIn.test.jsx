// @vitest-environment jsdom
import React, { useLayoutEffect } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The address when the app loads: back from Google, read before anything is imported.
vi.hoisted(() => window.history.replaceState(null, '', '/welcome#access_token=from-google&type=bearer'))

import { AuthProvider } from './AuthContext'
import { useAuth } from './useAuth'
import { supabase } from '../services/supabaseClient'
import { readLastUsed, saveLastUsed } from '../utils/lastUsed'

const user = { id: 'u1', email: 'fan@club.com', created_at: '2026-11-20T10:00:00Z', last_sign_in_at: '2026-12-28T09:30:00Z', user_metadata: {}, app_metadata: {} }
const session = (access_token) => ({ access_token, user })
let announce
let auth
const Probe = ({ onAuth }) => {
    const value = useAuth()
    useLayoutEffect(() => onAuth(value))
    return <p>{value.loading ? 'loading' : 'ready'}</p>
}

beforeEach(async () => {
    const data = {}
    Object.defineProperty(window, 'localStorage', { value: { getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = v) }, configurable: true })
    supabase.auth.onAuthStateChange.mockImplementation((fn) => {
        announce = (event, next) => act(() => fn(event, next))
        return { data: { subscription: { unsubscribe: vi.fn() } } }
    })
    render(<AuthProvider><Probe onAuth={(value) => { auth = value }} /></AuthProvider>)
    await waitFor(() => expect(screen.getByText('ready')).toBeTruthy())
})

describe('the way of the last sign-in', () => {
    it('is Google when supabase-js announces the session from Google', () => {
        announce('INITIAL_SESSION', null)
        expect(readLastUsed()).toBeNull()
        announce('SIGNED_IN', session('from-google'))
        expect(readLastUsed()).toBe('google')
    })

    it('is email after signing in with a password, and stays after signing out', async () => {
        supabase.auth.signInWithPassword.mockResolvedValueOnce({ data: { session: session('new'), user }, error: null })
        await act(() => auth.signIn({ email: 'fan@club.com', password: 'Barca2026!' }))
        expect(readLastUsed()).toBe('email')
        await act(() => auth.signOut())
        announce('SIGNED_OUT', null)
        expect(readLastUsed()).toBe('email')
    })

    it('is not changed by a wrong password, a new account, a renewed session or opening Google', async () => {
        saveLastUsed('google')
        supabase.auth.signInWithPassword.mockResolvedValueOnce({ data: { session: null, user: null }, error: { code: 'invalid_credentials' } })
        await act(() => auth.signIn({ email: 'fan@club.com', password: 'wrong' }))
        supabase.auth.signUp.mockResolvedValueOnce({ data: { session: session('new'), user }, error: null })
        await act(() => auth.signUp({ email: 'fan@club.com', password: 'Barca2026!', fullName: 'Leo Fan' }))
        announce('SIGNED_IN', session('new'))
        announce('TOKEN_REFRESHED', session('renewed'))
        expect(readLastUsed()).toBe('google')
        saveLastUsed('email')
        await act(() => auth.signInWithGoogle())
        expect(readLastUsed()).toBe('email')
    })
})
