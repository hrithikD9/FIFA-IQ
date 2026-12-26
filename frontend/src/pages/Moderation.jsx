import React from 'react'
import { RefreshCw } from 'lucide-react'
import HiddenProfiles from '../components/admin/HiddenProfiles'
import MutedUsers from '../components/admin/MutedUsers'
import ReportedComments from '../components/admin/ReportedComments'
import { Button, Pill } from '../components/football/ui'
import { useApi } from '../hooks/useApi'
import { fetchHiddenProfiles, fetchMutes, fetchReportedComments } from '../services/commentsApi'

/** The moderators' page: what people reported, who is muted, and whose profile is hidden. Admins have the same panels on /admin. */
const Moderation = () => {
    const reported = useApi('moderation-reported-comments', (signal) => fetchReportedComments(signal))
    const mutes = useApi('moderation-mutes', (signal) => fetchMutes(signal))
    const hidden = useApi('moderation-hidden-profiles', (signal) => fetchHiddenProfiles(signal))
    const refresh = () => [reported, mutes, hidden].forEach((q) => q.reload())
    const busy = reported.loading || mutes.loading || hidden.loading

    return (
        <div className="admin-focus flex flex-col gap-6">
            <header className="flex flex-wrap items-end justify-between gap-4">
                <div>
                    <Pill tone="accent">Comments</Pill>
                    <h1 className="mt-4 font-display text-4xl font-bold text-fi-strong sm:text-[44px]">Moderation</h1>
                    <p className="mt-2 text-[15px] text-fi-muted">Reported comments, muted users and hidden profiles. Admins can see each decision and who made it.</p>
                </div>
                <Button onClick={refresh} disabled={busy}>
                    <RefreshCw className={`size-4 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" /> Refresh
                </Button>
            </header>

            <ReportedComments query={reported} onMuteChanged={refresh} onProfileChanged={refresh} />

            <MutedUsers query={mutes} onChanged={refresh} />

            <HiddenProfiles query={hidden} onChanged={refresh} />
        </div>
    )
}

export default Moderation
