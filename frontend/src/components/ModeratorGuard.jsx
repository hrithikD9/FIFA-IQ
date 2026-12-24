import React from 'react'
import { Navigate } from 'react-router-dom'
import { useRole } from '../hooks/useRole'
import { ErrorState, Skeleton } from './football/ui'

/**
 * For /moderation: moderators and admins only, as the server says. Everyone else goes to their dashboard
 * with the same "Access Denied" banner as AdminGuard; ProtectedRoute sends visitors to /login.
 */
const ModeratorGuard = ({ children }) => {
    const { data, error, reload } = useRole()

    if (error) return <ErrorState as="h1" title="Couldn't check your access" error={error} onRetry={reload} />
    if (!data) {
        return (
            <div role="status">
                <span className="sr-only">Checking your access…</span>
                <Skeleton className="h-40" />
            </div>
        )
    }
    if (!data.can_moderate) {
        return <Navigate to="/dashboard" state={{ accessDenied: true, message: 'Access Denied: Moderator privileges required.' }} replace />
    }
    return children
}

export default ModeratorGuard
