import React from 'react'
import { useRole } from '../hooks/useRole'
import NotFound from '../pages/NotFound'
import { ErrorState, Skeleton } from './football/ui'

/** For /community: only people who can see it, as the server says. For everyone else the page isn't there, and nothing is asked. */
const CommunityGuard = ({ children }) => {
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
    return data.community ? children : <NotFound />
}

export default CommunityGuard
