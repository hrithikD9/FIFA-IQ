import React from 'react'
import { RefreshCw } from 'lucide-react'
import HiddenProfiles from '../components/admin/HiddenProfiles'
import MutedUsers from '../components/admin/MutedUsers'
import ReportedComments from '../components/admin/ReportedComments'
import ReportedMessages from '../components/admin/ReportedMessages'
import { Button, Pill } from '../components/football/ui'
import { useApi } from '../hooks/useApi'
import { useRole } from '../hooks/useRole'
import { fetchHiddenProfiles, fetchMutes, fetchReportedComments } from '../services/commentsApi'
import { fetchReportedMessages } from '../services/communityApi'

/** The moderators' page: what people reported, who is muted, and whose profile is hidden. Admins have the same panels on /admin. */
const Moderation = () => {
    const reported = useApi('moderation-reported-comments', (signal) => fetchReportedComments(signal))
    const community = Boolean(useRole().data?.community) // not while only admins can see it
    const messages = useApi(community ? 'moderation-reported-messages' : null, (signal) => fetchReportedMessages(signal))
    const mutes = useApi('moderation-mutes', (signal) => fetchMutes(signal))
    const hidden = useApi('moderation-hidden-profiles', (signal) => fetchHiddenProfiles(signal))
    const queries = [reported, messages, mutes, hidden]
    const refresh = () => queries.forEach((q) => q.reload())
    const busy = queries.some((q) => q.loading)

    return (
        <div className="admin-focus flex flex-col gap-6">
            <header className="flex flex-wrap items-end justify-between gap-4">
                <div>
                    <Pill tone="accent">{community ? 'Comments and Community' : 'Comments'}</Pill>
                    <h1 className="mt-4 font-display text-4xl font-bold text-fi-strong sm:text-[44px]">Moderation</h1>
                    <p className="mt-2 text-[15px] text-fi-muted">Reported comments{community && ' and messages'}, muted users and hidden profiles. Admins can see each decision and who made it.</p>
                </div>
                <Button onClick={refresh} disabled={busy}>
                    <RefreshCw className={`size-4 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" /> Refresh
                </Button>
            </header>

            <ReportedComments query={reported} onMuteChanged={refresh} onProfileChanged={refresh} />

            {community && <ReportedMessages query={messages} onMuteChanged={refresh} onProfileChanged={refresh} />}

            <MutedUsers query={mutes} onChanged={refresh} community={community} />

            <HiddenProfiles query={hidden} onChanged={refresh} />
        </div>
    )
}

export default Moderation
