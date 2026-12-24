import React from 'react'
import { RefreshCw } from 'lucide-react'
import MutedUsers from '../components/admin/MutedUsers'
import ReportedComments from '../components/admin/ReportedComments'
import { Button, Pill } from '../components/football/ui'
import { useApi } from '../hooks/useApi'
import { fetchMutes, fetchReportedComments } from '../services/commentsApi'

/** The moderators' page: what people reported, and who is muted. Admins have the same panels on /admin. */
const Moderation = () => {
    const reported = useApi('moderation-reported-comments', (signal) => fetchReportedComments(signal))
    const mutes = useApi('moderation-mutes', (signal) => fetchMutes(signal))
    const busy = reported.loading || mutes.loading

    return (
        <div className="admin-focus flex flex-col gap-6">
            <header className="flex flex-wrap items-end justify-between gap-4">
                <div>
                    <Pill tone="accent">Comments</Pill>
                    <h1 className="mt-4 font-display text-4xl font-bold text-fi-strong sm:text-[44px]">Moderation</h1>
                    <p className="mt-2 text-[15px] text-fi-muted">Comments and replies people reported, and who is muted. Admins can see each decision and who made it.</p>
                </div>
                <Button
                    onClick={() => {
                        reported.reload()
                        mutes.reload()
                    }}
                    disabled={busy}
                >
                    <RefreshCw className={`size-4 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" /> Refresh
                </Button>
            </header>

            <ReportedComments query={reported} onMuted={mutes.reload} />

            <MutedUsers query={mutes} />
        </div>
    )
}

export default Moderation
