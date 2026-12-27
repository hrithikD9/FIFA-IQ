import React, { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDown, Flag, MessagesSquare, Shield, Trash2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useNow } from '../../hooks/useNow'
import { SMALL_BUTTON, commentError, mutedText, textLang } from '../../utils/comments'
import { partsOf } from '../../utils/mentions'
import { localDate, localDateTime } from '../../utils/time'
import ClubLogo from '../comments/ClubLogo'
import HiddenPill from '../comments/HiddenPill'
import MuteControls from '../comments/MuteControls'
import FanCard from '../fans/FanCard'
import { FanName, FanPhoto } from '../fans/FanName'
import { Button } from '../football/ui'
import { useConfirm } from '../useConfirm'
import ActionButton from './ActionButton'
import Reactions from './Reactions'

const NEAR_PX = 40 // this close to the end still counts as being there

const dayName = (iso, now) => {
    const day = localDate(iso)
    if (day === localDate(now)) return 'Today'
    return day === localDate(now - 24 * 3600_000) ? 'Yesterday' : day
}

const timeOf = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

const SIDE_BUTTON = 'grid size-8 shrink-0 place-items-center rounded-lg'

/** A message by the app itself: nobody's, so nothing can be done with it but opening the room it is about. */
const AppMessage = ({ message: { id, body, created_at: at, author_name: author, app } }) => (
    <li data-id={id} className="flex justify-center py-1">
        <div className="flex max-w-[min(100%,34rem)] flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-fi-border bg-fi-surface px-4 py-2.5">
            <MessagesSquare className="size-5 shrink-0 text-fi-accent-light" aria-hidden="true" />
            <div className="min-w-0 flex-1 basis-44">
                <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-fi-muted">
                    <span className="font-semibold">{author}</span>
                    <time dateTime={at} title={localDateTime(at)}>
                        {timeOf(at)}
                    </time>
                </p>
                <p lang={textLang(body)} className="text-sm [overflow-wrap:anywhere] text-fi-strong">
                    {body}
                </p>
            </div>
            {app.room_id && (
                <Link
                    to={`/community/${app.room_id}`}
                    state={{ opened: true }}
                    className="inline-flex min-h-11 items-center rounded-lg text-sm font-semibold text-fi-link underline-offset-4 hover:text-fi-accent-light hover:underline"
                >
                    Open the room
                </Link>
            )}
        </div>
    </li>
)

/** `onRemove` and `onMuteChanged` (see MuteControls) are only for moderators. */
const Message = ({ message, reported, canReact, leftOut, onDelete, onReact, onReport, onOpenCard, onRemove, onMuteChanged }) => {
    const { id, body, created_at: at, author_name: author, is_mine: mine } = message
    const [busy, setBusy] = useState(null) // 'delete', 'report' or 'remove'
    const [failure, setFailure] = useState('')
    const [tools, setTools] = useState(false)

    const ask = useConfirm(
        (name) =>
            ({
                delete: { title: 'Delete this message?', text: 'This can’t be undone.', action: 'Delete', danger: true },
                report: !reported && { title: 'Report this message to the moderators?', action: 'Report' },
                remove: onRemove && { title: 'Remove this message for everyone?', text: 'This can’t be undone.', action: 'Remove', danger: true },
            })[name],
    )

    const run = async (name, action) => {
        if (busy || !(await ask(name))) return
        setBusy(name)
        setFailure('')
        try {
            await action(id)
        } catch (error) {
            setFailure(commentError(error))
        } finally {
            setBusy(null)
        }
    }
    const reportText = reported ? 'Reported' : busy === 'report' ? 'Reporting…' : 'Report'

    return (
        <li data-id={id} className={`flex flex-col gap-1 ${mine ? 'items-end' : 'items-start'}`}>
            <div className={`flex max-w-[min(100%,38rem)] items-end gap-2 ${mine ? 'pl-6' : ''}`}>
                {mine ? (
                    <button
                        type="button"
                        onClick={() => run('delete', onDelete)}
                        disabled={Boolean(busy)}
                        aria-label={`Delete your message from ${timeOf(at)}`}
                        className={`${SIDE_BUTTON} text-fi-muted hover:text-fi-loss disabled:opacity-50`}
                    >
                        <Trash2 className="size-4" aria-hidden="true" />
                    </button>
                ) : (
                    <FanPhoto onOpen={() => onOpenCard(message)} name={author} photoUrl={message.author_avatar} size="xs" />
                )}
                <div
                    className={`min-w-0 rounded-2xl px-3.5 py-2 ${
                        mine
                            ? 'rounded-br-sm bg-fi-accent text-fi-on-accent'
                            : 'rounded-bl-sm border border-fi-border bg-(--room-light-bubble) text-fi-text dark:bg-(--room-dark-bubble)'
                    }`}
                >
                    <p className="flex flex-wrap items-baseline gap-x-2 text-xs">
                        {mine ? (
                            <span className="text-[13px] font-semibold">You</span>
                        ) : (
                            // `after`: on a phone its bigger tap area stays around the name, away from the reactions above.
                            <FanName
                                onOpen={() => onOpenCard(message)}
                                className="after:size-auto after:transform-none min-w-0 text-[13px] font-semibold break-words text-(--room-light-name) has-[img]:pr-6 dark:text-(--room-dark-name)"
                            >
                                {author}
                                <ClubLogo id={message.author_club_id} />
                            </FanName>
                        )}
                        <time dateTime={at} title={localDateTime(at)} className={mine ? '' : 'text-fi-muted'}>
                            {timeOf(at)}
                        </time>
                        {message.hidden_reports != null && <HiddenPill reports={message.hidden_reports} />}
                    </p>
                    <p lang={textLang(body)} className="mt-0.5 text-[15px] leading-relaxed [overflow-wrap:anywhere] whitespace-pre-line">
                        {partsOf(body, message.mentions).map(({ text, n }, i) =>
                            n ? (
                                // `after`: as above, so that two names on two lines don't cover each other.
                                <FanName
                                    key={i}
                                    onOpen={() => onOpenCard({ ...message, mention: n, author_name: text.slice(1), author_avatar: null, author_club_id: null })}
                                    className="after:-inset-y-0.5! max-w-full bg-current/10 px-1 font-semibold [overflow-wrap:anywhere]"
                                >
                                    <span lang={textLang(text)}>{text}</span>
                                </FanName>
                            ) : (
                                text
                            ),
                        )}
                    </p>
                </div>
                {!mine && (
                    // aria-disabled, not disabled: the keyboard stays on it.
                    <button
                        type="button"
                        onClick={() => run('report', onReport)}
                        aria-disabled={reported || Boolean(busy) || undefined}
                        aria-label={`${reportText} message by ${author}`}
                        title={reportText}
                        className={`${SIDE_BUTTON} ${reported ? 'text-fi-loss' : 'text-fi-muted hover:text-fi-loss'} ${busy ? 'opacity-50' : ''}`}
                    >
                        <Flag className={`size-4 ${reported ? 'fill-current' : ''}`} aria-hidden="true" />
                    </button>
                )}
                {!mine && onRemove && (
                    <button
                        type="button"
                        onClick={() => setTools(!tools)}
                        aria-expanded={tools}
                        aria-label={`Moderate message by ${author}`}
                        title="Moderate"
                        className={`${SIDE_BUTTON} -ml-1 ${tools ? 'text-fi-strong' : 'text-fi-muted hover:text-fi-strong'}`}
                    >
                        <Shield className="size-4" aria-hidden="true" />
                    </button>
                )}
            </div>
            {tools && onRemove && (
                <div role="group" aria-label={`Moderate message by ${author}`} className="ml-10 flex flex-wrap gap-2 py-1">
                    <Button
                        onClick={() => run('remove', onRemove)}
                        disabled={Boolean(busy)}
                        aria-label={`Remove message by ${author}`}
                        className={`${SMALL_BUTTON} text-fi-loss!`}
                    >
                        {busy === 'remove' ? 'Removing…' : 'Remove'}
                    </Button>
                    <MuteControls name={author} mute={message.author_mute} messageId={id} onChanged={(mute) => onMuteChanged(id, mute)} className={SMALL_BUTTON} />
                </div>
            )}
            <Reactions message={message} canReact={canReact} leftOut={leftOut} onReact={onReact} />
            {failure && (
                <p role="alert" className="text-[13px] text-fi-loss">
                    {failure}
                </p>
            )}
        </li>
    )
}

/**
 * The messages, in a box that scrolls by itself. At the end it follows new messages. Further up, what the user is reading stays
 * where it is, whatever is added or deleted above and below, and a button tells how many are new. `chat` is useRoom(); `canWrite`:
 * the user is in the room and it is open. `leftOut`: see Reactions. `children`: what to say if there are no messages.
 */
const RoomMessages = ({ label, chat, canWrite, leftOut, children }) => {
    const { messages, more, opened, reported } = chat
    const now = useNow()
    const canReact = canWrite && !mutedText(chat.mutedUntil, now)
    const [cardOf, setCardOf] = useState(null) // here, not in the message: it stays open if that is deleted
    const box = useRef(null)
    const list = useRef(null)
    const place = useRef({ atEnd: true, rows: [] }) // the messages on screen and below, and how far each is from the top of the box
    const [atEnd, setAtEnd] = useState(true)
    const [seen, setSeen] = useState(opened) // the newest message when the user was last at the end

    const newest = messages.at(-1)?.id ?? 0
    if (atEnd && seen !== newest) setSeen(newest)
    const news = messages.filter((m) => m.id > seen && !m.is_mine).length
    const latest = messages.findLast((m) => m.id > opened && !m.is_mine)

    const remember = useCallback(() => {
        const { scrollHeight, scrollTop, clientHeight } = box.current
        const top = box.current.getBoundingClientRect().top
        const rows = [...list.current.querySelectorAll('[data-id]')].map((el) => ({ id: el.dataset.id, ...edges(el, top) }))
        const end = scrollHeight - scrollTop - clientHeight <= NEAR_PX
        place.current = { atEnd: end, rows: rows.filter((r) => r.bottom > 0) }
        setAtEnd(end)
    }, [])

    const toEnd = useCallback(() => {
        box.current.scrollTop = box.current.scrollHeight
        remember()
    }, [remember])

    // Before the browser paints: stay at the end, or put the first message that is still there back where it was.
    useLayoutEffect(() => {
        if (place.current.atEnd) return toEnd()
        const top = box.current.getBoundingClientRect().top
        for (const row of place.current.rows) {
            const el = list.current.querySelector(`[data-id="${row.id}"]`)
            if (!el) continue
            box.current.scrollTop += edges(el, top).top - row.top
            break
        }
        remember()
    }, [messages, toEnd, remember])

    // The user's own new message is always shown.
    const mine = messages.findLast((m) => m.is_mine && m.arrival)?.id ?? 0
    const shown = useRef(0)
    useLayoutEffect(() => {
        if (mine > shown.current) toEnd()
        shown.current = Math.max(shown.current, mine)
    }, [mine, toEnd])

    // The box gets smaller when a phone's keyboard opens or the text box grows. A layout effect: it ends before the box is gone.
    useLayoutEffect(() => {
        if (!window.ResizeObserver) return undefined
        const sizes = new ResizeObserver(() => place.current.atEnd && toEnd())
        sizes.observe(box.current)
        sizes.observe(list.current)
        return () => sizes.disconnect()
    }, [toEnd])

    return (
        <div className="relative min-h-0 flex-1">
            <div
                ref={box}
                role="region"
                aria-label={label}
                tabIndex={0}
                onScroll={remember}
                className="h-full overflow-y-auto overscroll-contain px-3 py-4 [overflow-anchor:none] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-fi-accent sm:px-6"
            >
                <div ref={list} className="flex min-h-full flex-col gap-3">
                    {more && (
                        <div className="flex flex-wrap justify-center gap-2 text-center">
                            <ActionButton
                                className={SMALL_BUTTON}
                                busyText="Loading…"
                                onAction={async () => {
                                    await chat.older()
                                    box.current?.focus({ preventScroll: true }) // the button may be gone, or far above
                                }}
                            >
                                Older messages
                            </ActionButton>
                        </div>
                    )}
                    {children}
                    <ol className="flex flex-col gap-1.5">
                        {messages.map((m, i) => {
                            const day = dayName(m.created_at, now)
                            const newDay = i === 0 || day !== dayName(messages[i - 1].created_at, now)
                            return (
                                <React.Fragment key={m.id}>
                                    {newDay && <li className="py-1 text-center text-xs font-semibold text-fi-muted">{day}</li>}
                                    {m.app ? (
                                        <AppMessage message={m} />
                                    ) : (
                                        <Message
                                            message={m}
                                            reported={reported.has(m.id)}
                                            canReact={canReact}
                                            leftOut={leftOut}
                                            onDelete={chat.remove}
                                            onReact={chat.react}
                                            onReport={chat.report}
                                            onOpenCard={setCardOf}
                                            onRemove={chat.canModerate ? chat.removeOther : undefined}
                                            onMuteChanged={chat.authorMuted}
                                        />
                                    )}
                                </React.Fragment>
                            )
                        })}
                    </ol>
                </div>
            </div>
            {!atEnd && (
                <Button onClick={toEnd} className="absolute! right-4 bottom-3 rounded-full! shadow-lg">
                    <ArrowDown className="size-4" aria-hidden="true" />
                    {news ? `${news} new ${news === 1 ? 'message' : 'messages'}` : 'Latest messages'}
                </Button>
            )}
            {/* Only new messages are read out, not the older ones that are loaded. */}
            <p role="status" lang={latest && textLang(latest.body)} className="sr-only">
                {latest && `${latest.author_name}: ${latest.body}`}
            </p>
            {/* Outside the room, so that it doesn't wear the room's colours. */}
            {cardOf && createPortal(<FanCard key={`${cardOf.id}-${cardOf.mention}`} message={cardOf} onClose={() => setCardOf(null)} onProfileChanged={chat.load} />, document.body)}
        </div>
    )
}

function edges(el, top) {
    const rect = el.getBoundingClientRect()
    return { top: rect.top - top, bottom: rect.bottom - top }
}

export default RoomMessages
