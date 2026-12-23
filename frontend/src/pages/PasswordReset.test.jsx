// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { supabase } from '../services/supabaseClient'
import ForgotPassword from './ForgotPassword'
import ResetPassword from './ResetPassword'

vi.mock('../services/publicApi', () => ({ fetchModelSummary: vi.fn(() => new Promise(() => {})) }))
vi.mock('../services/supabaseClient', () => ({
    supabase: { auth: { resetPasswordForEmail: vi.fn(), getSession: vi.fn(), updateUser: vi.fn(), onAuthStateChange: vi.fn() } },
}))

const show = (page) => render(<MemoryRouter>{page}</MemoryRouter>)

beforeEach(() => {
    vi.clearAllMocks()
    supabase.auth.getSession.mockResolvedValue({ data: { session: null }, error: null })
    supabase.auth.onAuthStateChange.mockImplementation((callback) => {
        callback('PASSWORD_RECOVERY', {})
        return { data: { subscription: { unsubscribe() {} } } }
    })
})

describe('ForgotPassword errors', () => {
    it.each([
        [{ status: 429, code: 'over_email_send_rate_limit', message: 'For security purposes, you can only request this after 42 seconds.' }, 'Please wait a minute before asking for another email.'],
        [{ status: 500, message: 'Error sending recovery email' }, 'We couldn’t send the email just now. Please try again in a few minutes.'],
        [{ status: 500, message: 'Database error finding user' }, 'We couldn’t send reset instructions right now. Please try again in a few minutes.'],
    ])('are in plain words (%o)', async (error, text) => {
        supabase.auth.resetPasswordForEmail.mockResolvedValue({ error })
        show(<ForgotPassword />)
        await userEvent.type(screen.getByLabelText('Email'), 'fan@club.com')
        await userEvent.click(screen.getByRole('button', { name: /send/i }))
        expect((await screen.findByRole('alert')).textContent).toBe(text)
    })
})

describe('ResetPassword errors', () => {
    it.each([
        [{ status: 422, code: 'same_password', message: 'New password should be different from the old password.' }, 'That’s your current password. Please choose a different one.'],
        [{ name: 'AuthSessionMissingError', message: 'Auth session missing!' }, 'This reset link has expired. Request a new one from “Forgot password?” on the sign-in page.'],
        [{ status: 500, message: 'Database error updating user' }, 'We couldn’t update your password right now. Please try again in a few minutes.'],
    ])('are in plain words (%o)', async (error, text) => {
        supabase.auth.updateUser.mockResolvedValue({ error })
        show(<ResetPassword />)
        await userEvent.type(await screen.findByLabelText('New password'), 'Barca2026!')
        await userEvent.type(screen.getByLabelText('Confirm new password'), 'Barca2026!')
        await userEvent.click(screen.getByRole('button', { name: /update password/i }))
        expect((await screen.findByRole('alert')).textContent).toBe(text)
    })

    it('shows the expired-link screen, not Supabase’s text, when the session can’t be read', async () => {
        supabase.auth.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe() {} } } })
        supabase.auth.getSession.mockResolvedValue({ data: { session: null }, error: { message: 'Invalid Refresh Token' } })
        show(<ResetPassword />)
        expect(await screen.findByText('This link has expired')).toBeTruthy()
        expect(screen.queryByText(/Refresh Token/)).toBeNull()
    })
})
