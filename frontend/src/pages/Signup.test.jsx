// @vitest-environment jsdom
import React from 'react'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { AuthContextObject } from '../context/useAuth'
import Signup from './Signup'
import { PUBLIC_PROFILE } from '../utils/profile'

vi.mock('../services/publicApi', () => ({ fetchModelSummary: vi.fn(() => new Promise(() => {})) }))
vi.mock('../services/teamApi', () => ({
    fetchTeams: vi.fn(async () => [
        { id: 81, name: 'FC Barcelona', short_name: 'Barça', tla: 'FCB', league: 'Primera Division', logo_url: 'https://c/81.png', flag_url: null },
        { id: 86, name: 'Real Madrid CF', short_name: 'Real Madrid', tla: 'RMA', league: 'Primera Division', logo_url: 'https://c/86.png', flag_url: null },
        { id: 760, name: 'Spain', short_name: 'Spain', tla: 'ESP', league: 'International', logo_url: null, flag_url: 'https://c/760.svg' },
    ]),
    fetchCatalogSquad: vi.fn(async () => [
        { id: 37428, name: 'Raphinha', position: 'Offence', position_group: 'ATT', nationality: 'Brazil' },
    ]),
}))

const renderSignup = (signUp, signInWithGoogle = vi.fn()) =>
    render(
        <AuthContextObject.Provider value={{ signUp, signInWithGoogle }}>
            <MemoryRouter initialEntries={['/signup']}>
                <Routes>
                    <Route path="/signup" element={<Signup />} />
                    <Route path="/dashboard" element={<p>dashboard page</p>} />
                </Routes>
            </MemoryRouter>
        </AuthContextObject.Provider>,
    )

const openForm = () => userEvent.click(screen.getByRole('button', { name: 'Continue with email' }))

const completeAccount = async () => {
    await openForm()
    await userEvent.type(screen.getByLabelText('Full name'), 'Hrithik Dev')
    await userEvent.type(screen.getByLabelText('Email'), 'Fan@Club.com')
    await userEvent.type(screen.getByLabelText('Password'), 'Barca2026!')
    await userEvent.type(screen.getByLabelText('Confirm password'), 'Barca2026!')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
}

const walkToPlayers = async () => {
    await completeAccount()
    await userEvent.click(await screen.findByRole('button', { name: /featured club.*fc barcelona/i }))
    await userEvent.click(screen.getByRole('button', { name: /continue/i }))
    await userEvent.click(screen.getByRole('radio', { name: /spain/i }))
    await userEvent.click(screen.getByRole('button', { name: /continue/i }))
}

describe('Signup wizard', () => {
    it('says on the first step that the profile is public, and what it shows', async () => {
        renderSignup(vi.fn())
        await openForm()
        expect(screen.getByText(PUBLIC_PROFILE)).toBeTruthy()
        expect(PUBLIC_PROFILE).toMatch(/^Your profile is public: .*name, photo, when you joined, favourite club and national team, league results and comments\.$/)
    })

    it('validates the account step before moving on', async () => {
        renderSignup(vi.fn())
        await openForm()
        await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
        expect(screen.getByText('Enter your name.')).toBeTruthy()
        expect(screen.getByText('Create your account')).toBeTruthy()
    })

    it.each([
        [new Error('Unsupported provider: provider is not enabled'), 'Google sign-in isn’t available right now. Please try again, or use your email.'],
        [new TypeError('Failed to fetch'), 'We couldn’t reach the server. Check your connection and try again.'],
    ])('explains a Google error in plain words, not Supabase’s (%s)', async (error, text) => {
        renderSignup(vi.fn(), vi.fn().mockRejectedValue(error))
        await userEvent.click(screen.getByRole('button', { name: 'Continue with Google' }))
        expect((await screen.findByRole('alert')).textContent).toBe(text)
    })

    it('features the club first and requires a club and a national team', async () => {
        renderSignup(vi.fn())
        await completeAccount()
        expect(await screen.findByText('Featured club')).toBeTruthy()
        const next = () => screen.getByRole('button', { name: /continue/i })
        expect(next().disabled).toBe(true) // no club yet
        await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Clubs' })).getByRole('radio', { name: /real madrid/i }))
        expect(next().disabled).toBe(false)
        await userEvent.click(next())
        expect(screen.getByText('Choose your national team')).toBeTruthy()
        expect(next().disabled).toBe(true) // no national team yet
    })

    it('creates the account last, with favourites stored on it, then opens the dashboard', async () => {
        const signUp = vi.fn().mockResolvedValue({ data: { session: {}, user: { identities: [{}] } }, error: null })
        renderSignup(signUp)
        await walkToPlayers()
        await userEvent.click(await screen.findByRole('button', { name: /raphinha/i }))
        expect(signUp).not.toHaveBeenCalled()
        await userEvent.click(screen.getByRole('button', { name: /create account/i }))

        expect(signUp).toHaveBeenCalledOnce()
        const args = signUp.mock.calls[0][0]
        expect(args).toMatchObject({ email: 'fan@club.com', password: 'Barca2026!', fullName: 'Hrithik Dev' })
        expect(args.metadata.favorites.club).toMatchObject({ id: 81, name: 'FC Barcelona', crest: 'https://c/81.png' })
        expect(args.metadata.favorites.national_team).toMatchObject({ id: 760, name: 'Spain', crest: 'https://c/760.svg' })
        expect(args.metadata.favorites.players).toEqual([{ id: 37428, name: 'Raphinha', position_group: 'ATT', team_id: 81 }])
        expect(await screen.findByText('dashboard page')).toBeTruthy()
    })

    it('asks to confirm the email when there is no session yet', async () => {
        const signUp = vi.fn().mockResolvedValue({ data: { session: null, user: { identities: [{}] } }, error: null })
        renderSignup(signUp)
        await walkToPlayers()
        await userEvent.click(await screen.findByRole('button', { name: /skip and create account/i }))
        expect(await screen.findByText('Confirm your email')).toBeTruthy()
        expect(screen.getByText('fan@club.com')).toBeTruthy()
    })

    it('shows a registered email exactly the same screen as a new one', async () => {
        const outcome = async (result) => {
            const view = renderSignup(vi.fn().mockResolvedValue(result))
            await walkToPlayers()
            await userEvent.click(await screen.findByRole('button', { name: /skip and create account/i }))
            await screen.findByText('Confirm your email')
            const html = view.container.innerHTML
            view.unmount()
            return html
        }
        const fresh = await outcome({ data: { session: null, user: { identities: [{}] } }, error: null })
        // Supabase's answers for a registered email, with email confirmation on and off.
        expect(await outcome({ data: { session: null, user: { identities: [] } }, error: null })).toBe(fresh)
        expect(await outcome({ data: { user: null, session: null }, error: { status: 422, code: 'user_already_exists', message: 'User already registered' } })).toBe(fresh)
        expect(fresh).not.toMatch(/already exists|registered/i)
    }, 15_000)

    it('offers sign-in and a password reset on the confirmation screen', async () => {
        renderSignup(vi.fn().mockResolvedValue({ data: { session: null, user: { identities: [] } }, error: null }))
        await walkToPlayers()
        await userEvent.click(await screen.findByRole('button', { name: /skip and create account/i }))
        const hint = await screen.findByText(/Already have an account\?/)
        expect(hint.textContent).toBe('Already have an account? Sign in or reset your password.')
        expect(within(hint).getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/login')
        expect(within(hint).getByRole('link', { name: 'reset your password' }).getAttribute('href')).toBe('/forgot-password')
    })

    it('keeps the user on the last step, with every choice, when the confirmation email cannot be sent', async () => {
        const signUp = vi
            .fn()
            .mockResolvedValueOnce({ data: { user: null, session: null }, error: { name: 'AuthApiError', status: 500, code: 'unexpected_failure', message: 'Error sending confirmation email' } })
            .mockResolvedValueOnce({ data: { session: null, user: { identities: [{}] } }, error: null })
        renderSignup(signUp)
        await walkToPlayers()
        await userEvent.click(await screen.findByRole('button', { name: /raphinha/i }))
        await userEvent.click(screen.getByRole('button', { name: /create account/i }))

        const alert = await screen.findByRole('alert')
        expect(alert.textContent).toContain('couldn’t send your confirmation email')
        expect(alert.textContent).toContain('Your choices are kept')
        expect(alert.textContent).not.toContain('Error sending')
        expect(screen.getByRole('button', { name: /raphinha/i }).getAttribute('aria-pressed')).toBe('true')

        await userEvent.click(screen.getByRole('button', { name: /create account/i }))
        expect(await screen.findByText('Confirm your email')).toBeTruthy()
        expect(signUp).toHaveBeenCalledTimes(2)
        expect(signUp.mock.calls[1][0]).toEqual(signUp.mock.calls[0][0])
    })

    it('explains a sign-up rate limit in plain words and stays on the step', async () => {
        const signUp = vi.fn().mockResolvedValue({
            data: { user: null, session: null },
            error: { name: 'AuthApiError', status: 429, code: 'over_email_send_rate_limit', message: 'email rate limit exceeded' },
        })
        renderSignup(signUp)
        await walkToPlayers()
        await userEvent.click(await screen.findByRole('button', { name: /skip and create account/i }))
        const alert = await screen.findByRole('alert')
        expect(alert.textContent).toContain('Too many sign-up emails')
        expect(alert.textContent).not.toContain('rate limit exceeded')
        expect(screen.getByRole('button', { name: /skip and create account/i })).toBeTruthy()
    })

    it('shows a friendly message, not the raw error, when the request itself fails', async () => {
        const signUp = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
        renderSignup(signUp)
        await walkToPlayers()
        await userEvent.click(await screen.findByRole('button', { name: /skip and create account/i }))
        const alert = await screen.findByRole('alert')
        expect(alert.textContent).toContain('couldn’t reach the server')
        expect(alert.textContent).not.toContain('Failed to fetch')
    })

    it('sends a weak-password error back to the account step with the details still filled in', async () => {
        const signUp = vi.fn().mockResolvedValue({
            data: { user: null, session: null },
            error: { name: 'AuthWeakPasswordError', status: 422, code: 'weak_password', message: 'Password is known to be weak and easy to guess' },
        })
        renderSignup(signUp)
        await walkToPlayers()
        await userEvent.click(await screen.findByRole('button', { name: /skip and create account/i }))
        expect((await screen.findByRole('alert')).textContent).toContain('too easy to guess')
        expect(screen.getByText('Create your account')).toBeTruthy()
        expect(screen.getByLabelText('Email').value).toBe('Fan@Club.com')
    })

    it('opens the form with "Continue with email", with the cursor in the first field', async () => {
        renderSignup(vi.fn())
        expect(screen.queryByLabelText('Full name')).toBeNull()
        await openForm()
        expect(document.activeElement).toBe(screen.getByLabelText('Full name'))
        expect(screen.queryByRole('button', { name: 'Continue with email' })).toBeNull()
        expect(['Full name', 'Email', 'Password', 'Confirm password'].map((l) => screen.getByLabelText(l).getAttribute('autocomplete'))).toEqual(['name', 'email', 'new-password', 'new-password'])
    })

    it('is still open, with everything typed, after coming back from the next step', async () => {
        renderSignup(vi.fn())
        await completeAccount()
        await userEvent.click(await screen.findByRole('button', { name: /back/i }))
        expect(['Full name', 'Email', 'Password', 'Confirm password'].map((l) => screen.getByLabelText(l).value)).toEqual(['Hrithik Dev', 'Fan@Club.com', 'Barca2026!', 'Barca2026!'])
        await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
        expect(await screen.findByText('Featured club')).toBeTruthy()
    })

    it('has no "Last used" tag', () => {
        Object.defineProperty(window, 'localStorage', { value: { getItem: () => 'google' }, configurable: true })
        renderSignup(vi.fn())
        expect(screen.queryByText('Last used')).toBeNull()
    })

    it('opens the Terms and the Privacy policy in a new tab, on the first step only', async () => {
        renderSignup(vi.fn())
        const line = screen.getByText(/^By continuing you agree/)
        expect([...line.querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.target])).toEqual([['/terms', '_blank'], ['/privacy', '_blank']])
        await completeAccount()
        await screen.findByText('Featured club')
        expect(screen.queryByText(/^By continuing you agree/)).toBeNull()
    })
})
