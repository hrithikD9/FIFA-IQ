import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { pageOf } from '../../utils/adminUsers'
import { textLang } from '../../utils/comments'
import { Button, EmptyState, Inset } from '../football/ui'
import LocalTime from './LocalTime'
import { Panel, PanelState } from './Panel'

const PAGE_SIZE = 10

const ACTIONS = {
    remove_comment: 'removed a comment by',
    remove_reply: 'removed a reply by',
    keep_comment: 'kept a comment and cleared its reports, by',
    keep_reply: 'kept a reply and cleared its reports, by',
    make_moderator: 'gave the moderator role to',
    remove_moderator: 'took the moderator role from',
    mute: 'muted',
    unmute: 'ended the mute of',
    hide_profile: 'hid the profile of',
    show_profile: 'showed the profile again of',
    announce_user: 'sent an announcement to',
    remove_message: 'removed a message by',
    keep_message: 'kept a message and cleared its reports, by',
}
/** Actions that aren't about one person. */
const FOR_ALL = {
    announce_everyone: 'sent an announcement to everyone',
    announce_moderators: 'sent an announcement to the moderators and admins',
    community_admins: 'made Community visible to admins only',
    community_moderators: 'made Community visible to moderators and admins only',
    community_everyone: 'made Community visible to everyone',
    community_talking_on: 'switched “People are talking” in Community on',
    community_talking_off: 'switched “People are talking” in Community off',
    community_typing_on: 'switched “is typing” in Community on',
    community_typing_off: 'switched “is typing” in Community off',
    community_mentions_on: 'switched mentions in Community on',
    community_mentions_off: 'switched mentions in Community off',
    live_alerts_on: 'switched alerts for goals, red cards and countdowns on',
    live_alerts_off: 'switched alerts for goals, red cards and countdowns off',
    push_on: 'switched notifications on phones and computers on',
    push_off: 'switched notifications on phones and computers off',
    push_ask_on: 'switched the question “turn notifications on?” on',
    push_ask_off: 'switched the question “turn notifications on?” off',
    weekly_email_on: 'switched the weekly email on',
    weekly_email_off: 'switched the weekly email off',
    news_on: 'switched News on',
    news_off: 'switched News off',
    news_hide: 'hid a headline in News',
    push_talking: 'changed when phones say “People are talking”:',
    room_read_only: 'made a Community room read-only:',
    room_open: 'opened a Community room again:',
    room_closed: 'closed a Community room:',
    match_room_created: 'made a Community match room:',
    match_room_deleted: 'deleted a Community match room:',
    request_approved: 'approved the request for a Community room:',
    request_declined: 'declined the request for a Community room:',
}

/** Names aren't unique, so the email is there too. `person` is null when the account is gone. */
const Person = ({ person }) => (
    <>
        <span className="font-semibold text-fi-strong">{person ? person.name || person.email : 'a deleted account'}</span>
        {person?.name && <span className="text-fi-muted"> ({person.email})</span>}
    </>
)

/** Only what someone wrote has a text: a comment (with its match), a message in Community (with its room), and an announcement. */
const hasText = (e) => e.external_match_id != null || e.chat_message_id != null || e.action.startsWith('announce_')

const Entry = ({ entry: e }) => (
    <Inset className="flex flex-col gap-2 p-4">
        <p className="text-sm leading-relaxed break-words text-fi-text">
            <Person person={e.actor} /> {FOR_ALL[e.action] ?? ACTIONS[e.action] ?? e.action}
            {!(e.action in FOR_ALL) && <> <Person person={e.target} /></>}
            {e.muted_until && (
                <>
                    {' until '}
                    <LocalTime iso={e.muted_until} />
                </>
            )}
            {e.room_name && (
                <>
                    {e.action in FOR_ALL ? ' ' : `${e.muted_until ? ', for a message' : ''} in the Community room `}
                    <span lang={textLang(e.room_name)} className="font-semibold text-fi-strong">
                        {e.room_name}
                    </span>
                </>
            )}
        </p>
        {!hasText(e) ? null : e.comment_text ? (
            <blockquote lang={textLang(e.comment_text)} className="border-l-2 border-fi-border pl-3 text-sm leading-relaxed break-words whitespace-pre-line text-fi-text">
                {e.comment_text}
            </blockquote>
        ) : (
            <p className="text-sm text-fi-muted">The text was erased with the account.</p>
        )}
        <p className="text-xs text-fi-muted">
            <LocalTime iso={e.created_at} />
            {e.external_match_id != null && (
                <>
                    {' · '}
                    <Link to={`/results/${e.external_match_id}`} className="font-semibold text-fi-link hover:text-fi-accent-light">
                        Open the match →
                    </Link>
                </>
            )}
        </p>
    </Inset>
)

const Entries = ({ entries }) => {
    const [page, setPage] = useState(1)
    const shown = pageOf(entries, page, PAGE_SIZE)
    if (!entries.length) return <EmptyState title="Nothing in the log yet." />
    return (
        <>
            <ul aria-label="Moderation log" className="flex flex-col gap-4">
                {shown.rows.map((e) => (
                    <li key={e.id}>
                        <Entry entry={e} />
                    </li>
                ))}
            </ul>
            {shown.pages > 1 && (
                <nav aria-label="Moderation log pages" className="flex flex-wrap items-center justify-between gap-4">
                    <p className="text-sm text-fi-muted tabular-nums" aria-live="polite">
                        Showing {shown.from}–{shown.to} of {entries.length}
                    </p>
                    <div className="flex gap-2">
                        <Button onClick={() => setPage(shown.page - 1)} disabled={shown.page <= 1}>
                            <ChevronLeft className="size-4" aria-hidden="true" /> Previous
                        </Button>
                        <Button onClick={() => setPage(shown.page + 1)} disabled={shown.page >= shown.pages}>
                            Next <ChevronRight className="size-4" aria-hidden="true" />
                        </Button>
                    </div>
                </nav>
            )}
        </>
    )
}

/** Admin panel: who removed or kept which comment or message, muted someone, hid a profile, changed a role or a room, decided on a requested room, or sent an announcement, and when. `query` is the useApi query of the log. */
const ModerationLog = ({ query }) => (
    <Panel title="Moderation log" subtitle="Decisions about comments, Community, mutes, profiles and roles, and announcements · the latest 200">
        <PanelState query={query} label="the moderation log">
            {(data) => <Entries entries={data.entries} />}
        </PanelState>
    </Panel>
)

export default ModerationLog
