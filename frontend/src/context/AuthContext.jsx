import React, { useEffect, useMemo, useState } from 'react'
import { AuthContextObject } from './useAuth'
import { supabase } from '../services/supabaseClient'
import { avatarFor, customAvatar } from '../utils/avatar'

const mapAuthUser = (authUser) => {
    if (!authUser) {
        return null
    }

    const userMetadata = authUser.user_metadata ?? {}
    const appMetadata = authUser.app_metadata ?? {}

    // Admin status must come only from server-controlled app metadata. User
    // metadata is writable by the account owner and cannot grant privileges.
    const isAdmin = Boolean(
        appMetadata.is_admin ||
        appMetadata.role === 'admin'
    )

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
    const favoriteClub = userMetadata.favorites?.club?.id != null ? userMetadata.favorites.club : null
    const favoriteNation = userMetadata.favorites?.national_team?.id != null ? userMetadata.favorites.national_team : null

    return {
        id: authUser.id,
        email,
        user_metadata: userMetadata,
        app_metadata: appMetadata,
        fullName,
        name: fullName,
        firstName,
        isAdmin,
        role: isAdmin ? 'admin' : 'user',
        favorites: userMetadata.favorites ?? null,
        favoriteClub,
        favoriteNation,
        // Uploaded photo (only from the user's own folder), then Google's, else initials.
        avatarUrl: avatarFor(authUser.id, userMetadata, appMetadata),
        customAvatarUrl: customAvatar(authUser.id, userMetadata),
        provider: appMetadata.provider ?? 'email',
        createdAt: authUser.created_at ?? null,
        // Every non-admin account picks a club and a national team (sign-up wizard,
        // or /welcome for Google sign-ups and accounts created before the wizard).
        needsOnboarding: !isAdmin && !(favoriteClub && favoriteNation),
    }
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
        }

        initializeAuth()

        const { data: authListener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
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

    const signIn = async ({ email, password }) => {
        const result = await supabase.auth.signInWithPassword({ email, password })

        if (result.data.session) {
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
    const signOut = async (options) => {
        const { error } = await supabase.auth.signOut(options)

        if (error) {
            throw error
        }
    }

    // Re-fetch the latest Supabase auth user and push it through mapAuthUser so
    // that any consumers (Navbar, Profile, guards) reflect metadata/profile
    // changes immediately after an updateUser() call, without waiting on the
    // onAuthStateChange round-trip.
    const refreshUser = async () => {
        const { data, error } = await supabase.auth.getUser()

        if (error) {
            throw error
        }

        setUser(mapAuthUser(data.user))
        return mapAuthUser(data.user)
    }

    const value = useMemo(
        () => ({
            supabase,
            session,
            user,
            loading,
            isAuthenticated: Boolean(session?.user),
            signUp,
            signIn,
            signInWithGoogle,
            signOut,
            refreshUser,
            login: signIn,
            logout: signOut,
        }),
        [loading, session, user],
    )

    return <AuthContextObject.Provider value={value}>{children}</AuthContextObject.Provider>
}
