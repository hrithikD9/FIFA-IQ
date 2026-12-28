import React, { useState } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../context/useAuth'
import { linkErrorFrom } from '../utils/authErrors'

// Only some people may open these. Signing out there doesn't bring the next person back to them.
const STAFF_PAGE = /^\/(admin|moderation)\/?$/i

const ProtectedRoute = () => {
    const { user, loading } = useAuth()
    const location = useLocation()
    const [wasSignedIn, setWasSignedIn] = useState(Boolean(user))
    if (user && !wasSignedIn) setWasSignedIn(true)

    if (loading) {
        return (
            <div className="grid min-h-dvh place-items-center bg-fi-bg dark:bg-[#0b0e14]">
                <div className="flex flex-col items-center gap-4">
                    <svg className="size-10 animate-spin text-fi-accent dark:text-[#ADC6FF]" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <circle className="opacity-20" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                        <path className="opacity-90" fill="currentColor" d="M4 12a8 8 0 0 1 8-8V1.5A10.5 10.5 0 0 0 1.5 12H4Z" />
                    </svg>
                    <p className="text-xs font-bold uppercase tracking-[0.3em] text-fi-muted dark:text-[#8C909F]">Loading FIFA-IQ</p>
                </div>
            </div>
        )
    }

    if (!user) {
        if (wasSignedIn && STAFF_PAGE.test(location.pathname)) return <Navigate to="/login" replace />
        // Google sign-in comes back to /welcome, with an error in the URL if it was cancelled.
        const googleError = location.pathname === '/welcome' ? linkErrorFrom(location)?.code : null
        return <Navigate to="/login" state={googleError ? { googleError } : { from: location }} replace />
    }

    return <Outlet />
}

export default ProtectedRoute
