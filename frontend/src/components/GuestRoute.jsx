import React from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../context/useAuth'

/** A signed-in user's home: the admin overview for admins, else their dashboard. */
const homeFor = (user) => (user?.isAdmin ? '/admin' : '/dashboard')

/**
 * For /login and /signup: a visitor who is already signed in goes home (or back to the page
 * that sent them here) instead of seeing the form again. This is also where a confirmation
 * link lands: supabase-js signs the user in from the link, and they continue to the app.
 * While the session is still loading the page shows as usual.
 */
const GuestRoute = ({ children }) => {
    const { isAuthenticated, user, loading } = useAuth()
    const location = useLocation()

    if (!loading && isAuthenticated && user) {
        const from = location.state?.from
        const back = from?.pathname && !['/login', '/signup'].includes(from.pathname) ? `${from.pathname}${from.search ?? ''}` : null
        return <Navigate to={back ?? homeFor(user)} replace />
    }
    return children
}

export default GuestRoute
