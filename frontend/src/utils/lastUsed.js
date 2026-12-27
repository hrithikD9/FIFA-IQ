/*
 * How this browser last signed in ("google" or "email"), for the "Last used" tag on the
 * sign-in page. Only that one word is saved.
 */

const KEY = 'fifa-iq-last-used'
const NEW_ACCOUNT_MS = 10_000

export const readLastUsed = () => {
    try {
        const saved = window.localStorage.getItem(KEY)
        return ['google', 'email'].includes(saved) ? saved : null
    } catch {
        return null // storage blocked: no tag
    }
}

export const saveLastUsed = (way) => {
    try {
        window.localStorage.setItem(KEY, way)
    } catch {
        // storage blocked: no tag
    }
}

// Google comes back to /welcome with a new access token in the address, and nothing else does.
// Read here, when the app loads: supabase-js empties the address once it has checked the token.
const { pathname, hash = '' } = globalThis.location ?? {}
let googleToken = pathname === '/welcome' ? new URLSearchParams(hash.slice(1)).get('access_token') : null

/**
 * Called with every session supabase-js announces. Only the one made from Google's token is a
 * sign-in: a reload, a renewed session and a tab in focus again have no token in the address.
 */
export const rememberGoogleSignIn = (session) => {
    if (!googleToken || session?.access_token !== googleToken) return
    googleToken = null
    // Supabase creates a new account in the same moment as its first sign-in.
    const { created_at: created, last_sign_in_at: signedIn } = session.user ?? {}
    if (Date.parse(signedIn) - Date.parse(created) > NEW_ACCOUNT_MS) saveLastUsed('google')
}
