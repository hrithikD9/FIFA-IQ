import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { AuthContextObject } from './useAuth'
import { supabase } from '../services/supabaseClient'
import { avatarFor, customAvatar } from '../utils/avatar'
import { rememberGoogleSignIn, saveLastUsed } from '../utils/lastUsed'
import { dropSubscription, forgetDevice } from '../utils/push'
import { isAdmin } from '../utils/roles'

const mapAuthUser = (authUser) => {
    if (!authUser) {
        return null
    }

    const userMetadata = authUser.user_metadata ?? {}
    const appMetadata = authUser.app_metadata ?? {}

    // Admin status must come only from server-controlled app metadata. User
    // metadata is writable by the account owner and cannot grant privileges.
    const admin = isAdmin(appMetadata)

    // Resolve a display name from common metadata keys used across the auth flows.
    const fullName =
        userMetadata.full_name ??
        userMetadata.fullName ??
        userMetadata.name ??
        null

    // Derive a friendly first name with a safe fallback chain:
    // Full Name -> first token -> email username -> 'User'.
    const email = authUser.email ?? null
    const trimmedFullName = typeof fullName === 'string' ? fullName.trim() : ''
    const firstName = trimmedFullName
        ? trimmedFullName.split(' ')[0]
        : email
          ? email.split('@')[0]
          : 'User'

    // Favourites saved by the sign-up wizard (football-data ids). Older accounts used
    // a different shape and are asked to choose again.
    const savedClub = userMetadata.favorites?.club?.id != null ? userMetadata.favorites.club : null
    // Accounts from before the change have football-data's own name for La Liga.
    const favoriteClub = savedClub?.league === 'Primera Division' ? { ...savedClub, league: 'La Liga' } : savedClub
    const favoriteNation = userMetadata.favorites?.national_team?.id != null ? userMetadata.favorites.national_team : null

    return {
        id: authUser.id,
        email,
        user_metadata: userMetadata,
        app_metadata: appMetadata,
        fullName,
        name: fullName,
        firstName,
        isAdmin: admin,
        role: admin ? 'admin' : 'user',
        favorites: userMetadata.favorites ?? null,
        favoriteClub,
        favoriteNation,
        // Uploaded photo (the backend's copy, or from the user's own folder), then Google's, else initials.
        avatarUrl: avatarFor(authUser.id, userMetadata, appMetadata),
        customAvatarUrl: customAvatar(authUser.id, userMetadata, appMetadata),
        provider: appMetadata.provider ?? 'email',
        createdAt: authUser.created_at ?? null,
        // Every non-admin account picks a club and a national team (sign-up wizard,
        // or /welcome for Google sign-ups and accounts created before the wizard).
        needsOnboarding: !admin && !(favoriteClub && favoriteNation),
    }
}

const sameJson = (a, b) => JSON.stringify(a ?? {}) === JSON.stringify(b ?? {})

/**
 * Save the server's current user into the session stored in this browser.
 *
 * The backend changes user_metadata (name, photo) through the admin API, so the copy
 * supabase-js keeps in local storage is out of date: getUser() reads the new user but
 * doesn't save it, and the stored copy comes back on reload and whenever the tab
 * regains focus (SIGNED_IN), until the next token refresh, up to an hour later.
 * refreshSession() replaces the stored copy and tells every open tab.
 */
const renewSession = async () => {
    const { data, error } = await supabase.auth.refreshSession()
    if (error || !data?.session) throw error ?? new Error('No session to refresh')
    return data.session
}

export const AuthProvider = ({ children }) => {
    const [session, setSession] = useState(null)
    const [user, setUser] = useState(null)
    const [loading, setLoading] = useState(true)

    useEffect(() => {
        let isMounted = true

        const initializeAuth = async () => {
            const { data } = await supabase.auth.getSession()

            if (!isMounted) {
                return
            }

            setSession(data.session ?? null)
            setUser(mapAuthUser(data.session?.user))
            setLoading(false)

            // The stored session may predate a change saved elsewhere (another device,
            // or before this fix): compare with the server once and renew it if needed.
            if (!data.session) return
            const { data: fresh, error } = await supabase.auth.getUser()
            const stale = fresh?.user && !sameJson(fresh.user.user_metadata, data.session.user?.user_metadata)
            if (!isMounted || error || !stale) return
            setUser(mapAuthUser(fresh.user))
            try {
                await renewSession() // onAuthStateChange gets the renewed session
            } catch {
                // offline or signed out meanwhile: the fresh user is still shown
            }
        }

        initializeAuth()

        const { data: authListener } = supabase.auth.onAuthStateChange((event, nextSession) => {
            if (event === 'SIGNED_OUT') dropSubscription() // also when it was done on another device
            rememberGoogleSignIn(nextSession)
            setSession(nextSession ?? null)
            setUser(mapAuthUser(nextSession?.user))
            setLoading(false)
        })

        return () => {
            isMounted = false
            authListener.subscription.unsubscribe()
        }
    }, [])

    // Persist full_name into user_metadata at registration so mapAuthUser can
    // derive firstName/fullName across the app without a second write.
    // `metadata` (e.g. favourites chosen in the sign-up wizard) is stored with the
    // account at creation, so it survives email confirmation and works in any browser.
    const signUp = async ({ email, password, fullName, metadata = {} }) => {
        const data = { ...metadata, ...(fullName ? { full_name: fullName } : {}) }
        const result = await supabase.auth.signUp({
            email,
            password,
            options: {
                emailRedirectTo: `${window.location.origin}/login`,
                ...(Object.keys(data).length ? { data } : {}),
            },
        })

        if (result.data.session) {
            setSession(result.data.session)
            setUser(mapAuthUser(result.data.session.user))
        }

        return result
    }

    // A new confirmation email for an account that hasn't confirmed yet. The link goes to
    // /login, like the one sent at sign-up. Returns { error } (null on success).
    const resendConfirmation = async (email) => {
        const { error } = await supabase.auth.resend({
            type: 'signup',
            email,
            options: { emailRedirectTo: `${window.location.origin}/login` },
        })
        return { error: error ?? null }
    }

    const signIn = async ({ email, password }) => {
        const result = await supabase.auth.signInWithPassword({ email, password })

        if (result.data.session) {
            saveLastUsed('email')
            setSession(result.data.session)
            setUser(mapAuthUser(result.data.session.user))
            setLoading(false)
        }

        return result
    }

    const signInWithGoogle = async () => {
        const { data, error } = await supabase.auth.signInWithOAuth({
            provider: 'google',
            options: {
                // /welcome finishes the profile for new Google users and sends
                // returning users on to their dashboard.
                redirectTo: `${window.location.origin}/welcome`,
            },
        })

        if (error) {
            throw error
        }

        return data
    }

    // { scope: 'global' } signs out every device, not just this browser.
    const userId = user?.id
    const signOut = useCallback(
        async (options) => {
            await forgetDevice(userId, options?.scope === 'global') // while the server still knows who asks
            const { error } = await supabase.auth.signOut(options)

            if (error) {
                throw error
            }
        },
        [userId],
    )

    // After a profile change (backend or updateUser()): load the latest user, save it
    // into the stored session so reloads and other tabs keep it (see renewSession),
    // and push it to every consumer (top bar, sidebar, profile, guards) at once.
    const refreshUser = async () => {
        let authUser
        try {
            const renewed = await renewSession()
            setSession(renewed)
            authUser = renewed.user
        } catch {
            const { data, error } = await supabase.auth.getUser() // at least this page shows it
            if (error) {
                throw error
            }
            authUser = data.user
        }

        const mapped = mapAuthUser(authUser)
        setUser(mapped)
        return mapped
    }

    const value = useMemo(
        () => ({
            supabase,
            session,
            user,
            loading,
            isAuthenticated: Boolean(session?.user),
            signUp,
            resendConfirmation,
            signIn,
            signInWithGoogle,
            signOut,
            refreshUser,
            login: signIn,
            logout: signOut,
        }),
        [loading, session, user, signOut],
    )

    return <AuthContextObject.Provider value={value}>{children}</AuthContextObject.Provider>
}
