import React, { useEffect, useRef, useState } from 'react'
import { useNow } from '../../hooks/useNow'
import { commentError, textLang, timeLeft } from '../../utils/comments'
import HiddenPill from '../comments/HiddenPill'
import MuteControls from '../comments/MuteControls'
import { Button, EmptyState, Inset, Pill } from '../football/ui'
import { useConfirm } from '../useConfirm'
import HideProfile from './HideProfile'
import LocalTime from './LocalTime'
import { Panel, PanelState } from './Panel'

/** One reported comment or message. `kind`: see Reported. `onAction(action)` resolves to an error message, or to nothing when the row is about to go. `onMuteChanged`: see MuteControls. `onProfileChanged`: see HideProfile. */
const ReportedRow = ({ kind, item: c, onAction, onMuteChanged, onProfileChanged }) => {
    const muteLeft = timeLeft(c.author_mute?.muted_until, useNow())
    const [busy, setBusy] = useState(null) // 'remove' or 'keep'
    const [failure, setFailure] = useState('')

    const pressed = useRef(null)
    const noun = kind.noun(c)

    // A disabled button loses focus: give it back once a refused action has enabled it again.
    useEffect(() => {
        if (failure && !busy && document.activeElement === document.body) pressed.current.focus()
    }, [failure, busy])

    const ask = useConfirm(() => ({ title: `Remove this ${kind.whole(c)} for everyone?`, text: 'This can’t be undone.', action: 'Remove', danger: true, about: c.body }))

    const run = async (action, button) => {
        if (action === 'remove' && !(await ask())) return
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
                {kind.where(c)}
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
                    onClick={(e) => run('remove', e.currentTarget)}
                    disabled={Boolean(busy)}
                    aria-label={`Remove ${noun} by ${c.author_name}`}
                    className="text-fi-loss!"
                >
                    {busy === 'remove' ? 'Removing…' : `Remove ${noun}`}
                </Button>
                {!c.is_mine && c.author_public_id && (
                    <HideProfile name={c.author_name} publicId={c.author_public_id} hidden={c.author_hidden} onChanged={onProfileChanged} />
                )}
                {!c.is_mine && <MuteControls name={c.author_name} mute={c.author_mute} {...kind.muteFrom(c)} onChanged={onMuteChanged} />}
            </div>
        </Inset>
    )
}

/**
 * Admin panel: comments or messages people reported, hidden ones first. `kind` is what differs (ReportedComments.jsx, ReportedMessages.jsx):
 *
 *   list                the name of the list in the query's data and, after "Reported", in the panel's title
 *   noun(c), whole(c)   what `c` is, and what goes with it when it is removed
 *   where(c)            links to where it was written
 *   remove(id), keep(id), and muteFrom(c): the props that tell MuteControls whom to mute
 *
 * `query` is the useApi or useFreshApi query of them; `onHandled` runs after each decision, `onMuteChanged` after muting or unmuting someone and
 * `onProfileChanged` after hiding or showing their profile: both load the list again too, as others can be by the same person.
 */
const Reported = ({ kind, query, onHandled, onMuteChanged, onProfileChanged }) => {
    const [handled, setHandled] = useState([]) // rows removed or kept; "Refresh" brings new rows, so a comment reported again shows again
    const [changes, setChanges] = useState(() => new Map()) // what changed here for the author, by loaded row, until the new rows are there
    const [message, setMessage] = useState('') // for screen readers
    const title = `Reported ${kind.list}`
    const body = useRef(null)
    const latest = useRef(query)
    const rows = query.data?.[kind.list].filter((c) => !handled.includes(c)) ?? []

    useEffect(() => {
        latest.current = query
    })

    // The pressed button goes away with its row, and focus would be lost with it.
    useEffect(() => {
        if (handled.length && document.activeElement === document.body) body.current?.focus()
    }, [handled])

    const act = async (comment, action) => {
        try {
            await (action === 'remove' ? kind.remove : kind.keep)(comment.id)
        } catch (error) {
            if (error?.status !== 404) return commentError(error) // 404: already removed, e.g. by its author
        }
        setHandled((list) => [...list, comment])
        // Rows that loaded meanwhile, or are about to, can still have this one.
        if (latest.current.loading || latest.current.data !== query.data) latest.current.reload()
        const noun = kind.noun(comment)
        setMessage(`${noun[0].toUpperCase()}${noun.slice(1)} ${action === 'remove' ? 'removed' : 'kept, reports cleared'}.`)
        onHandled?.()
    }

    const authorChanged = (comment, change, text, tell) => {
        setChanges((map) => new Map(map).set(comment, { ...map.get(comment), ...change }))
        setMessage(text)
        tell?.()
    }

    return (
        <Panel
            title={title}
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
            <div ref={body} tabIndex={-1} data-list={kind.list}>
                <PanelState query={query} label={title.toLowerCase()}>
                    {() =>
                        rows.length === 0 ? (
                            <EmptyState title={`No ${title.toLowerCase()}.`} />
                        ) : (
                            <ul aria-label={title} className="flex flex-col gap-4">
                                {rows.map((c) => (
                                    <li key={c.id} data-row={c.id}>
                                        <ReportedRow
                                            kind={kind}
                                            item={{ ...c, ...changes.get(c) }}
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

export default Reported
