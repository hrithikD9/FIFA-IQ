import { describe, expect, it } from 'vitest'
import { ACCOUNT_STEP_KINDS, authErrorKind, linkErrorFrom, resendErrorMessage, signUpErrorMessage } from './authErrors'

describe('authErrorKind', () => {
    it.each([
        [{ status: 429, code: 'over_email_send_rate_limit', message: 'email rate limit exceeded' }, 'rate_limit'],
        [{ status: 429, code: 'over_request_rate_limit', message: 'Request rate limit reached' }, 'rate_limit'],
        [{ message: 'For security purposes, you can only request this after 30 seconds.', status: 429 }, 'rate_limit'],
        [{ status: 500, code: 'unexpected_failure', message: 'Error sending confirmation email' }, 'email_send'],
        [{ status: 500, message: 'Error sending magic link email' }, 'email_send'],
        [{ status: 400, code: 'email_not_confirmed', message: 'Email not confirmed' }, 'unconfirmed'],
        [{ code: 'user_already_exists', message: 'User already registered' }, 'exists'],
        [{ code: 'weak_password', message: 'Password should be at least 8 characters.' }, 'weak_password'],
        [{ code: 'email_address_invalid', message: 'Email address "x" is invalid' }, 'invalid_email'],
        [{ name: 'AuthRetryableFetchError', message: '' }, 'network'],
        [new TypeError('Failed to fetch'), 'network'],
        [{ message: 'Database error saving new user' }, 'unknown'],
    ])('sorts %o as %s', (error, kind) => {
        expect(authErrorKind(error)).toBe(kind)
    })

    it('returns null for no error', () => {
        expect(authErrorKind(null)).toBeNull()
    })
})

describe('messages', () => {
    it('never repeat the raw Supabase text', () => {
        const raw = 'Error sending confirmation email'
        expect(signUpErrorMessage({ status: 500, message: raw })).not.toContain(raw)
        expect(resendErrorMessage({ status: 500, message: raw })).not.toContain(raw)
        expect(signUpErrorMessage({ message: 'Database error saving new user' })).toContain('couldn’t create your account')
    })

    it('send only email and password problems back to the account step', () => {
        expect([...ACCOUNT_STEP_KINDS].sort()).toEqual(['exists', 'invalid_email', 'weak_password'])
    })
})

describe('linkErrorFrom', () => {
    it('reads the error Supabase puts in the hash', () => {
        expect(linkErrorFrom({ hash: '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired' })).toEqual({
            code: 'otp_expired',
        })
    })

    it('prefers query parameters over the hash', () => {
        expect(linkErrorFrom({ search: '?error_code=bad_jwt', hash: '#error_code=otp_expired' })).toEqual({ code: 'bad_jwt' })
    })

    it('falls back to the error name when there is no code', () => {
        expect(linkErrorFrom({ search: '?error=access_denied' })).toEqual({ code: 'access_denied' })
    })

    it('ignores ordinary URLs and sign-in tokens', () => {
        expect(linkErrorFrom({ search: '', hash: '' })).toBeNull()
        expect(linkErrorFrom({ hash: '#access_token=abc&type=signup' })).toBeNull()
        expect(linkErrorFrom()).toBeNull()
    })
})
