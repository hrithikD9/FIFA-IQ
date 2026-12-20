/*
 * Friendly text for Supabase Auth errors. Raw messages ("Error sending confirmation email",
 * "email rate limit exceeded") are never shown: each error is sorted into a kind by its code,
 * status or message, and every kind has a fixed sentence.
 */

/** What went wrong: rate_limit, email_send, unconfirmed, exists, weak_password, invalid_email, network or unknown. */
export const authErrorKind = (error) => {
    if (!error) return null
    const code = String(error.code ?? '')
    const message = String(error.message ?? '')
    if (code.startsWith('over_') || code.endsWith('_rate_limit') || error.status === 429 || /rate limit|too many requests/i.test(message)) {
        return 'rate_limit'
    }
    if (/error sending .*(email|mail)|smtp/i.test(message)) return 'email_send'
    if (code === 'email_not_confirmed' || /email not confirmed/i.test(message)) return 'unconfirmed'
    if (['user_already_exists', 'email_exists'].includes(code) || /already (been )?registered|already exists/i.test(message)) return 'exists'
    if (code === 'weak_password' || /password.*(weak|short|at least|known)/i.test(message)) return 'weak_password'
    if (code === 'email_address_invalid' || code === 'validation_failed' || /invalid.*email|email.*invalid/i.test(message)) {
        return 'invalid_email'
    }
    if (error.name === 'AuthRetryableFetchError' || /failed to fetch|network|load failed/i.test(message)) return 'network'
    return 'unknown'
}

const SIGN_UP = {
    rate_limit: 'Too many sign-up emails have been sent in a short time. Please wait a few minutes, then try again. Your choices are kept.',
    email_send: 'We couldn’t send your confirmation email just now. Please try again in a few minutes. Your choices are kept.',
    exists: 'An account with this email already exists. Sign in instead, or reset your password.',
    weak_password: 'That password is too easy to guess. Please choose a different one.',
    invalid_email: 'Enter a valid email address.',
    network: 'We couldn’t reach the server. Check your connection and try again. Your choices are kept.',
    unknown: 'We couldn’t create your account right now. Please try again in a few minutes. Your choices are kept.',
}

/** Sign-up errors that need a change on the account step (email or password); the others keep the user where they are. */
export const ACCOUNT_STEP_KINDS = new Set(['exists', 'weak_password', 'invalid_email'])

export const signUpErrorMessage = (error) => SIGN_UP[authErrorKind(error)] ?? SIGN_UP.unknown

const RESEND = {
    rate_limit: 'Please wait a minute before asking for another email.',
    email_send: 'We couldn’t send the email just now. Please try again in a few minutes.',
    invalid_email: 'Enter a valid email address.',
    network: 'We couldn’t reach the server. Check your connection and try again.',
    unknown: 'We couldn’t send a new link right now. Please try again in a few minutes.',
}

export const resendErrorMessage = (error) => RESEND[authErrorKind(error)] ?? RESEND.unknown

/**
 * An error Supabase put in the URL when a link it sent didn't work (expired, already used,
 * or invalid), e.g. /login#error=access_denied&error_code=otp_expired&error_description=...
 * Query parameters win over the hash, as in supabase-js. Returns { code } or null.
 */
export const linkErrorFrom = ({ search = '', hash = '' } = {}) => {
    const params = new URLSearchParams(hash.replace(/^#/, ''))
    new URLSearchParams(search).forEach((value, key) => params.set(key, value))
    if (!params.get('error') && !params.get('error_code') && !params.get('error_description')) return null
    return { code: params.get('error_code') || params.get('error') || 'unknown' }
}
