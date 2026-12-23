/*
 * Friendly text for Supabase Auth errors. Raw messages ("Error sending confirmation email",
 * "email rate limit exceeded") are never shown: each error is sorted into a kind by its code,
 * status or message, and every kind has a fixed sentence.
 */

/**
 * What went wrong: rate_limit, email_send, unconfirmed, exists, credentials, same_password,
 * no_session, weak_password, invalid_email, network or unknown.
 */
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
    if (code === 'invalid_credentials' || /invalid login/i.test(message)) return 'credentials'
    if (code === 'same_password' || /different from the old password/i.test(message)) return 'same_password'
    if (error.name === 'AuthSessionMissingError' || ['session_not_found', 'session_expired'].includes(code) || /session missing/i.test(message)) {
        return 'no_session'
    }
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
    weak_password: 'That password is too easy to guess. Please choose a different one.',
    invalid_email: 'Enter a valid email address.',
    network: 'We couldn’t reach the server. Check your connection and try again. Your choices are kept.',
    unknown: 'We couldn’t create your account right now. Please try again in a few minutes. Your choices are kept.',
}

/** Sign-up errors that need a change on the account step (email or password); the others keep the user where they are. */
export const ACCOUNT_STEP_KINDS = new Set(['weak_password', 'invalid_email'])

export const signUpErrorMessage = (error) => SIGN_UP[authErrorKind(error)] ?? SIGN_UP.unknown

const RESEND = {
    rate_limit: 'Please wait a minute before asking for another email.',
    email_send: 'We couldn’t send the email just now. Please try again in a few minutes.',
    invalid_email: 'Enter a valid email address.',
    network: 'We couldn’t reach the server. Check your connection and try again.',
    unknown: 'We couldn’t send a new link right now. Please try again in a few minutes.',
}

export const resendErrorMessage = (error) => RESEND[authErrorKind(error)] ?? RESEND.unknown

const OFFLINE = 'We couldn’t reach the server. Check your connection and try again.'

const SIGN_IN = {
    credentials: 'That email and password don’t match an account.',
    rate_limit: 'Too many sign-in attempts. Please wait a few minutes, then try again.',
    invalid_email: 'Enter a valid email address.',
    network: OFFLINE,
    unknown: 'We couldn’t sign you in right now. Please try again in a few minutes.',
}

export const signInErrorMessage = (error) => SIGN_IN[authErrorKind(error)] ?? SIGN_IN.unknown

const GOOGLE_UNAVAILABLE = 'Google sign-in isn’t available right now. Please try again, or sign in with your email.'

export const googleErrorMessage = (error) => (authErrorKind(error) === 'network' ? OFFLINE : GOOGLE_UNAVAILABLE)

/** For someone sent back from Google without being signed in; `code` is from linkErrorFrom. */
export const googleReturnMessage = (code) =>
    code === 'access_denied' ? 'Google sign-in was cancelled. You can try again, or sign in with your email.' : GOOGLE_UNAVAILABLE

const RESET_REQUEST = {
    rate_limit: 'Please wait a minute before asking for another email.',
    email_send: 'We couldn’t send the email just now. Please try again in a few minutes.',
    invalid_email: 'Enter a valid email address.',
    network: OFFLINE,
    unknown: 'We couldn’t send reset instructions right now. Please try again in a few minutes.',
}

export const resetRequestErrorMessage = (error) => RESET_REQUEST[authErrorKind(error)] ?? RESET_REQUEST.unknown

const NEW_PASSWORD = {
    same_password: 'That’s your current password. Please choose a different one.',
    weak_password: 'That password is too easy to guess. Please choose a different one.',
    no_session: 'This reset link has expired. Request a new one from “Forgot password?” on the sign-in page.',
    rate_limit: 'Too many attempts. Please wait a few minutes, then try again.',
    network: OFFLINE,
    unknown: 'We couldn’t update your password right now. Please try again in a few minutes.',
}

export const newPasswordErrorMessage = (error) => NEW_PASSWORD[authErrorKind(error)] ?? NEW_PASSWORD.unknown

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
