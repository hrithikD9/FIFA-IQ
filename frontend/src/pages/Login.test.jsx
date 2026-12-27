// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContextObject } from '../context/useAuth'
import { resetResendCooldown } from '../utils/resendCooldown'
import ProtectedRoute from '../components/ProtectedRoute'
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
                    <Route element={<ProtectedRoute />}>
                        <Route path="/welcome" element={<p>welcome page</p>} />
                        <Route path="/players" element={<p>players page</p>} />
                    </Route>
                    <Route path="/teams/81" element={<p>team page</p>} />
                </Routes>
            </MemoryRouter>
        </AuthContextObject.Provider>,
    )

const openForm = () => userEvent.click(screen.getByRole('button', { name: 'Continue with email' }))

const fill = async () => {
    if (!screen.queryByLabelText('Email')) await openForm()
    await userEvent.type(screen.getByLabelText('Email'), 'fan@club.com')
    await userEvent.type(screen.getByLabelText('Password'), 'Barca2026!')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

// Screen readers read these boxes again whenever something in them changes.
const inLiveRegion = (el) => el.closest('[role="alert"], [role="status"], [aria-live]')

beforeEach(resetResendCooldown)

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
        expect((await screen.findByRole('alert')).textContent).toBe('Google sign-in isn’t available right now. Please try again, or use your email.')
    })

    it.each([
        [{ status: 429, code: 'over_request_rate_limit', message: 'Request rate limit reached' }, 'Too many sign-in attempts'],
        [{ status: 500, message: 'Database error querying schema' }, 'couldn’t sign you in right now'],
        [new TypeError('Failed to fetch'), 'couldn’t reach the server'],
    ])('never shows Supabase’s own text (%o)', async (error, text) => {
        const signIn = error instanceof TypeError ? vi.fn().mockRejectedValue(error) : vi.fn().mockResolvedValue({ data: {}, error })
        renderLogin({ signIn })
        await fill()
        const alert = await screen.findByRole('alert')
        expect(alert.textContent).toContain(text)
        expect(alert.textContent).not.toContain(error.message)
    })

    it.each([
        ['/welcome?error=access_denied&error_description=The+user+denied+the+request', 'Google sign-in was cancelled. You can try again, or sign in with your email.'],
        ['/welcome#error=access_denied&error_description=The+user+denied+the+request', 'Google sign-in was cancelled. You can try again, or sign in with your email.'],
        ['/welcome?error=server_error&error_code=unexpected_failure&error_description=Unable+to+exchange+external+code', 'Google sign-in isn’t available right now. Please try again, or use your email.'],
    ])('explains a return from Google without signing in (%s)', async (entry, text) => {
        const signIn = vi.fn().mockResolvedValue({ data: { user: { app_metadata: {} } }, error: null })
        renderLogin({ user: null, loading: false, signIn }, entry)
        expect(screen.getByRole('alert').textContent).toBe(text)
        await fill()
        expect(await screen.findByText('dashboard page')).toBeTruthy() // not back to the address with the error
    })

    it('says nothing about Google when another page asked for sign-in', async () => {
        renderLogin({ user: null, loading: false, signIn: vi.fn() }, '/players')
        await openForm()
        expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy()
        expect(screen.queryByRole('alert')).toBeNull()
    })

    it('asks an unconfirmed user to confirm their email, with a resend button', async () => {
        const signIn = vi.fn().mockResolvedValue({
            data: { user: null, session: null },
            error: { name: 'AuthApiError', status: 400, code: 'email_not_confirmed', message: 'Email not confirmed' },
        })
        const resendConfirmation = vi.fn().mockResolvedValue({ error: null })
        renderLogin({ signIn, resendConfirmation })
        await fill()

        expect(await screen.findByText('Please confirm your email')).toBeTruthy()
        expect(screen.queryByText('Email not confirmed')).toBeNull()
        await userEvent.click(screen.getByRole('button', { name: 'Resend confirmation email' }))
        expect(resendConfirmation).toHaveBeenCalledWith('fan@club.com')
        expect(await screen.findByRole('button', { name: 'Resend in 60s' })).toHaveProperty('disabled', true)
        expect(screen.getByText(/a new link is on its way/)).toBeTruthy()
        expect(inLiveRegion(screen.getByRole('button', { name: 'Resend in 60s' }))).toBeNull()

        // Pressing "Sign in" again doesn't allow another email.
        await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
        expect(signIn).toHaveBeenCalledTimes(2)
        expect(await screen.findByRole('button', { name: /^Resend in \d+s$/ })).toHaveProperty('disabled', true)
        expect(resendConfirmation).toHaveBeenCalledOnce()
    })

    it.each([
        ['/login#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired', 'has expired or has already been used'],
        ['/login?error=access_denied&error_code=bad_jwt&error_description=Invalid+JWT', 'isn’t valid any more'],
    ])('explains a broken confirmation link (%s) and offers a new one', async (entry, text) => {
        const resendConfirmation = vi.fn().mockResolvedValue({ error: null })
        renderLogin({ signIn: vi.fn(), resendConfirmation }, entry)

        const alert = screen.getByRole('alert')
        expect(alert.textContent).toContain(text)
        expect(alert.textContent).not.toMatch(/invalid JWT|Email link is invalid/i)

        const button = screen.getByRole('button', { name: 'Send a new confirmation link' })
        await userEvent.click(button)
        expect(resendConfirmation).not.toHaveBeenCalled()
        expect(screen.getByText('Enter your email address first.')).toBeTruthy()

        await userEvent.type(screen.getByLabelText('Email'), 'Fan@Club.com')
        await userEvent.click(button)
        expect(resendConfirmation).toHaveBeenCalledWith('fan@club.com')
        expect(inLiveRegion(await screen.findByRole('button', { name: 'Resend in 60s' }))).toBeNull()
    })

    it('shows no link notice on a normal visit', () => {
        renderLogin({ signIn: vi.fn() })
        expect(screen.queryByRole('alert')).toBeNull()
    })
})

describe('Login: the form behind "Continue with email"', () => {
    const closed = () => expect(screen.queryByLabelText('Email')).toBeNull()

    it('is closed at first, and opens with the cursor in the email field', async () => {
        renderLogin({ signIn: vi.fn() })
        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Sign in to FIFA-IQ')
        closed()
        await openForm()
        expect(document.activeElement).toBe(screen.getByLabelText('Email'))
        expect(screen.queryByRole('button', { name: 'Continue with email' })).toBeNull()
        expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeTruthy()
        expect(screen.getByRole('link', { name: 'Forgot password?' }).getAttribute('href')).toBe('/forgot-password')
        // Password managers look at these.
        expect(screen.getByLabelText('Email').getAttribute('autocomplete')).toBe('email')
        expect(screen.getByLabelText('Password').getAttribute('autocomplete')).toBe('current-password')
        expect(screen.getByLabelText('Password').closest('form')).toBe(screen.getByLabelText('Email').closest('form'))
    })

    it('works with the keyboard only', async () => {
        const signIn = vi.fn().mockResolvedValue({ data: { user: { app_metadata: {} } }, error: null })
        renderLogin({ signIn })
        screen.getByRole('button', { name: 'Continue with Google' }).focus()
        await userEvent.tab()
        await userEvent.keyboard('{Enter}')
        await userEvent.keyboard('fan@club.com')
        await userEvent.tab()
        await userEvent.tab() // past "Forgot password?"
        await userEvent.keyboard('Barca2026!{Enter}')
        expect(signIn).toHaveBeenCalledWith({ email: 'fan@club.com', password: 'Barca2026!' })
    })

    it.each([
        ['an email from another page', { pathname: '/login', state: { email: 'fan@club.com' } }],
        ['a notice after a password reset', { pathname: '/login', state: { message: 'Password updated. Sign in with your new password.' } }],
        ['an expired confirmation link', '/login#error=access_denied&error_code=otp_expired'],
        ['a wrong confirmation link', '/login?error=access_denied&error_code=bad_jwt'],
    ])('is open from the start with %s', (_, entry) => {
        renderLogin({ signIn: vi.fn() }, entry)
        expect(screen.getByLabelText('Email').value).toBe(entry.state?.email ?? '')
        expect(screen.queryByRole('button', { name: 'Continue with email' })).toBeNull()
        if (entry.state?.message) expect(screen.getByRole('status').textContent).toBe(entry.state.message)
    })

    it('stays closed with a Google error, which goes away on the next try', async () => {
        const signIn = vi.fn().mockResolvedValue({ data: {}, error: { code: 'invalid_credentials' } })
        renderLogin({ user: null, loading: false, signIn }, '/welcome#error=access_denied')
        expect(screen.getByRole('alert').textContent).toContain('Google sign-in was cancelled')
        closed()
        await fill()
        expect((await screen.findByRole('alert')).textContent).toContain('don’t match an account')
    })

    it('stays closed when a page only asked for sign-in', () => {
        renderLogin({ user: null, loading: false }, '/players')
        closed()
    })

    it('links to the Terms and the Privacy policy', () => {
        renderLogin({})
        const line = screen.getByText(/^By continuing you agree/)
        expect(line.textContent).toBe('By continuing you agree to the Terms and the Privacy policy.')
        expect([...line.querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.target])).toEqual([['/terms', ''], ['/privacy', '']])
    })
})

describe('Login: "Last used"', () => {
    const remember = (word) => Object.defineProperty(window, 'localStorage', { value: { getItem: (k) => (k === 'fifa-iq-last-used' ? word : null) }, configurable: true })
    afterEach(() => remember(null))

    it.each([
        ['google', 'Continue with Google', 'Continue with email'],
        ['email', 'Continue with email', 'Continue with Google'],
    ])('%s: a tag on "%s", and the form stays closed', (word, button, other) => {
        remember(word)
        renderLogin({})
        const tag = screen.getByText('Last used')
        expect(screen.getByRole('button', { name: button }).getAttribute('aria-describedby')).toBe(tag.id)
        expect(screen.getByRole('button', { name: other }).hasAttribute('aria-describedby')).toBe(false)
        expect(screen.queryByLabelText('Email')).toBeNull()
    })

    it('no tag on a first visit', () => {
        renderLogin({})
        expect(screen.queryByText('Last used')).toBeNull()
    })
})
