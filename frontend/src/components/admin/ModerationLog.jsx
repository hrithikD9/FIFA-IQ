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
    announce_everyone: 'sent an announcement to everyone',
    announce_moderators: 'sent an announcement to the moderators and admins',
    announce_user: 'sent an announcement to',
}
const TO_A_GROUP = ['announce_everyone', 'announce_moderators']

/** Names aren't unique, so the email is there too. `person` is null when the account is gone. */
const Person = ({ person }) => (
    <>
        <span className="font-semibold text-fi-strong">{person ? person.name || person.email : 'a deleted account'}</span>
        {person?.name && <span className="text-fi-muted"> ({person.email})</span>}
    </>
)

/** A role change, a hidden or shown profile and the end of a mute have no match and no text; an announcement has a text but no match. */
const Entry = ({ entry: e }) => (
    <Inset className="flex flex-col gap-2 p-4">
        <p className="text-sm leading-relaxed break-words text-fi-text">
            <Person person={e.actor} /> {ACTIONS[e.action] ?? e.action}
            {!TO_A_GROUP.includes(e.action) && <> <Person person={e.target} /></>}
            {e.muted_until && (
                <>
                    {' until '}
                    <LocalTime iso={e.muted_until} />
                </>
            )}
        </p>
        {e.external_match_id == null && !e.action.startsWith('announce_') ? null : e.comment_text ? (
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

/** Admin panel: who removed or kept which comment, muted someone, hid a profile, changed a role or sent an announcement, and when. `query` is the useApi query of the log. */
const ModerationLog = ({ query }) => (
    <Panel title="Moderation log" subtitle="Decisions about comments, mutes, profiles and roles, and announcements · the latest 200">
        <PanelState query={query} label="the moderation log">
            {(data) => <Entries entries={data.entries} />}
        </PanelState>
    </Panel>
)

export default ModerationLog
