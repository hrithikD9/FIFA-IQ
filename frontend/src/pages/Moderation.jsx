import React from 'react'
import { RefreshCw } from 'lucide-react'
import ReportedComments from '../components/admin/ReportedComments'
import { Button, Pill } from '../components/football/ui'
import { useApi } from '../hooks/useApi'
import { fetchReportedComments } from '../services/commentsApi'

/** The moderators' page: what people reported. Admins have the same panel on /admin. */
const Moderation = () => {
    const reported = useApi('moderation-reported-comments', (signal) => fetchReportedComments(signal))

    return (
        <div className="admin-focus flex flex-col gap-6">
            <header className="flex flex-wrap items-end justify-between gap-4">
                <div>
                    <Pill tone="accent">Comments</Pill>
                    <h1 className="mt-4 font-display text-4xl font-bold text-fi-strong sm:text-[44px]">Moderation</h1>
                    <p className="mt-2 text-[15px] text-fi-muted">Comments and replies people reported. Admins can see each decision and who made it.</p>
                </div>
                <Button onClick={reported.reload} disabled={reported.loading}>
                    <RefreshCw className={`size-4 ${reported.loading ? 'animate-spin' : ''}`} aria-hidden="true" /> Refresh
                </Button>
            </header>

            <ReportedComments query={reported} />
        </div>
    )
}

export default Moderation
