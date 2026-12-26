import React, { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useNow } from '../../hooks/useNow'
import { clearCommentReports, removeComment } from '../../services/commentsApi'
import { commentError, textLang, timeLeft, withReplies } from '../../utils/comments'
import HiddenPill from '../comments/HiddenPill'
import MuteControls from '../comments/MuteControls'
import { Button, EmptyState, Inset, Pill } from '../football/ui'
import HideProfile from './HideProfile'
import LocalTime from './LocalTime'
import { Panel, PanelState } from './Panel'

/** One reported comment. `onAction(action)` resolves to an error message, or to nothing when the row is about to go. `onMuteChanged`: see MuteControls. `onProfileChanged`: see HideProfile. */
const ReportedComment = ({ comment: c, onAction, onMuteChanged, onProfileChanged }) => {
    const muteLeft = timeLeft(c.author_mute?.muted_until, useNow())
    const [busy, setBusy] = useState(null) // 'remove' or 'keep'
    const [failure, setFailure] = useState('')

    const pressed = useRef(null)
    const noun = c.parent_id ? 'reply' : 'comment'
    const parentLink = `/results/${c.external_match_id}#comment-${c.parent_id ?? c.id}`

    // A disabled button loses focus: give it back once a refused action has enabled it again.
    useEffect(() => {
        if (failure && !busy && document.activeElement === document.body) pressed.current.focus()
    }, [failure, busy])

    const run = async (action, button) => {
        pressed.current = button
        setBusy(action)
        setFailure('')
        const message = await onAction(action)
        if (!message) return
        setFailure(message)
        setBusy(null)
    }

    return (
        <Inset className="flex flex-col gap-3 p-4">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <p className="min-w-0 font-semibold break-words text-fi-strong">{c.author_name}</p>
                {c.parent_id && <Pill>Reply</Pill>}
                {c.hidden ? (
                    <HiddenPill reports={c.reports} />
                ) : (
                    <Pill tone="draw">
                        {c.reports} report{c.reports === 1 ? '' : 's'}
                    </Pill>
                )}
                {muteLeft && <Pill>Muted · {muteLeft} left</Pill>}
                {c.author_hidden && <Pill>Profile hidden</Pill>}
            </div>
            <p lang={textLang(c.body)} className="text-sm leading-relaxed break-words whitespace-pre-line text-fi-text">
                {c.body}
            </p>
            <p className="text-xs leading-relaxed text-fi-muted">
                <Link to={c.parent_id ? `${parentLink}-reply-${c.id}` : parentLink} className="font-semibold text-fi-link hover:text-fi-accent-light">
                    {c.match ? `${c.match.home} vs ${c.match.away}` : `Match ${c.external_match_id}`} →
                </Link>
                {c.parent_id && (
                    <>
                        {' · '}
                        <Link to={parentLink} className="font-semibold text-fi-link hover:text-fi-accent-light">
                            Comment it replies to →
                        </Link>
                    </>
                )}
                <br />
                First reported <LocalTime iso={c.first_reported_at} /> · Last reported <LocalTime iso={c.last_reported_at} />
            </p>
            {failure && (
                <p role="alert" className="text-[13px] text-fi-loss">
                    {failure}
                </p>
            )}
            <div className="flex flex-wrap gap-2">
                <Button onClick={(e) => run('keep', e.currentTarget)} disabled={Boolean(busy)} aria-label={`Keep and clear reports: ${noun} by ${c.author_name}`}>
                    {busy === 'keep' ? 'Clearing…' : 'Keep and clear reports'}
                </Button>
                <Button
                    onClick={(e) => window.confirm(`Remove this ${withReplies(c)} for everyone? This can’t be undone.`) && run('remove', e.currentTarget)}
                    disabled={Boolean(busy)}
                    aria-label={`Remove ${noun} by ${c.author_name}`}
                    className="text-fi-loss!"
                >
                    {busy === 'remove' ? 'Removing…' : `Remove ${noun}`}
                </Button>
                {!c.is_mine && c.author_public_id && (
                    <HideProfile name={c.author_name} publicId={c.author_public_id} hidden={c.author_hidden} onChanged={onProfileChanged} />
                )}
                {!c.is_mine && <MuteControls name={c.author_name} mute={c.author_mute} commentId={c.id} onChanged={onMuteChanged} />}
            </div>
        </Inset>
    )
}

/** Admin panel: comments people reported, hidden ones first. `query` is the useApi query of them; `onHandled` runs after each decision, `onMuteChanged` after muting or unmuting someone and `onProfileChanged` after hiding or showing their profile: both load the comments again too, as others can be by the same person. */
const ReportedComments = ({ query, onHandled, onMuteChanged, onProfileChanged }) => {
    const [handled, setHandled] = useState([]) // rows removed or kept; "Refresh" brings new rows, so a comment reported again shows again
    const [changes, setChanges] = useState(() => new Map()) // what changed here for the author, by loaded row, until the new rows are there
    const [message, setMessage] = useState('') // for screen readers
    const body = useRef(null)
    const latest = useRef(query)
    const rows = query.data?.comments.filter((c) => !handled.includes(c)) ?? []

    useEffect(() => {
        latest.current = query
    })

    // The pressed button goes away with its row, and focus would be lost with it.
    useEffect(() => {
        if (handled.length && document.activeElement === document.body) body.current?.focus()
    }, [handled])

    const act = async (comment, action) => {
        try {
            await (action === 'remove' ? removeComment : clearCommentReports)(comment.id)
        } catch (error) {
            if (error?.status !== 404) return commentError(error) // 404: already removed, e.g. by its author
        }
        setHandled((list) => [...list, comment])
        // Rows that loaded meanwhile, or are about to, can still have this one.
        if (latest.current.loading || latest.current.data !== query.data) latest.current.reload()
        setMessage(`${comment.parent_id ? 'Reply' : 'Comment'} ${action === 'remove' ? 'removed' : 'kept, reports cleared'}.`)
        onHandled?.()
    }

    const authorChanged = (comment, change, text, tell) => {
        setChanges((map) => new Map(map).set(comment, { ...map.get(comment), ...change }))
        setMessage(text)
        tell?.()
    }

    return (
        <Panel
            title="Reported comments"
            subtitle="Hidden from everyone but the author after 3 reports, until you decide"
            right={
                rows.length > 0 && (
                    <Pill tone="loss">
                        {rows.length} <span className="sr-only">to review</span>
                    </Pill>
                )
            }
        >
            <p role="status" className="sr-only">
                {message}
            </p>
            <div ref={body} tabIndex={-1}>
                <PanelState query={query} label="reported comments">
                    {() =>
                        rows.length === 0 ? (
                            <EmptyState title="No reported comments." />
                        ) : (
                            <ul aria-label="Reported comments" className="flex flex-col gap-4">
                                {rows.map((c) => (
                                    <li key={c.id}>
                                        <ReportedComment
                                            comment={{ ...c, ...changes.get(c) }}
                                            onAction={(action) => act(c, action)}
                                            onMuteChanged={(mute, text) => authorChanged(c, { author_mute: mute }, text, onMuteChanged)}
                                            onProfileChanged={(hidden, text) => authorChanged(c, { author_hidden: hidden }, text, onProfileChanged)}
                                        />
                                    </li>
                                ))}
                            </ul>
                        )
                    }
                </PanelState>
            </div>
        </Panel>
    )
}

export default ReportedComments
