import React, { useCallback, useContext, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation } from 'react-router-dom'
import { AuthContextObject } from '../../context/useAuth'
import { useMatchComments } from '../../hooks/useMatchComments'
import { commentError, commenterName, rememberStripHeight, stripHeight } from '../../utils/comments'
import { Button, Card, ErrorState, Eyebrow, PlayerAvatar, Segmented, Skeleton } from '../football/ui'
import ClubLogo from './ClubLogo'
import CommentForm from './CommentForm'
import CommentItem from './CommentItem'
import ReplyThread from './ReplyThread'
import TopComments from './TopComments'

const SORTS = [
    { value: 'newest', label: 'Newest' },
    { value: 'liked', label: 'Most liked' },
]

/** Bring `el` into view and move focus to it. */
const goTo = (el, block) => {
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView?.({ behavior: still ? 'auto' : 'smooth', block })
    el.focus({ preventScroll: true })
}

/**
 * goTo(), and stay there while the page above is still loading and pushing `el` down: until
 * the reader does something, for 10 seconds at most.
 */
const goToAndStay = (el, block) => {
    goTo(el, block)
    if (!window.ResizeObserver) return
    const growing = new ResizeObserver(() => el.scrollIntoView({ block }))
    const done = new AbortController()
    done.signal.addEventListener('abort', () => growing.disconnect())
    for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
        window.addEventListener(type, () => done.abort(), { signal: done.signal, passive: true })
    }
    setTimeout(() => done.abort(), 10_000)
    growing.observe(document.body)
}

const Section = ({ match, user, supabase }) => {
    const id = useId()
    const heading = useRef(null)
    const topHeading = useRef(null)
    const composer = useRef(null)
    const lastOld = useRef(null) // "Show more" pressed: the id of the comment above the ones it adds
    const [focus, setFocus] = useState(null) // { id }: move focus to this comment, or to the heading if it's gone
    const [message, setMessage] = useState('') // for screen readers
    const {
        top, comments, total, loading, error, sort, setSort, hasMore, capped, showMore, showAll, reload,
        threads, openThread, closeThread, post, reply, edit, toggleLike, reported, report, remove, canModerate, authorMuted, mutedUntil,
    } = useMatchComments(match.id, supabase, user.id)
    const name = commenterName(user)
    const itemId = (commentId) => `${id}-comment-${commentId}`

    useEffect(() => {
        if (focus) (document.getElementById(`${id}-comment-${focus.id}`) ?? heading.current)?.focus()
    }, [focus, id])

    // Otherwise focus would be lost when the last page loads and the button goes away.
    useEffect(() => {
        if (lastOld.current == null || !comments) return
        const at = comments.findIndex((c) => c.id === lastOld.current)
        if (at === comments.length - 1) return // not loaded yet
        lastOld.current = null
        if (at >= 0) document.getElementById(`${id}-comment-${comments[at + 1].id}`)?.focus()
    }, [comments, id])

    // A link to one comment (#comment-5) or reply (#comment-5-reply-8), from a notification: go there
    // once it has loaded, loading more if it isn't on the first page, and opening its thread.
    // `key` is new for every click, also on the same link.
    const { hash, key } = useLocation()
    const [linked, linkedReply] = /^#comment-(\d+)(?:-reply-(\d+))?$/.exec(hash)?.slice(1).map((n) => n && Number(n)) ?? []
    const followed = useRef(null)
    const opened = useRef(null)
    const thread = linkedReply && threads[linked]
    const goneComment = linked && comments && !loading && !error && !hasMore && !comments.some((c) => c.id === linked)
    const goneReply = thread?.replies && !thread.loading && !thread.error && !thread.replies.some((r) => r.id === linkedReply)
    useEffect(() => {
        if (!linked || !comments || loading || followed.current === key) return
        let el = document.getElementById(`${id}-comment-${linked}`)
        if (!el && hasMore) return showAll()
        if (!el && error) return // "Try again" is on screen
        if (el && linkedReply) {
            if (opened.current !== key) {
                opened.current = key
                return void openThread(linked) // also when it is open: the reply may be newer
            }
            if (thread?.loading) return
            const reply = document.getElementById(`${id}-comment-${linkedReply}`)
            if (reply || (thread && !thread.error)) el = reply // else stay at the comment: "Try again" is under it
        }
        followed.current = key
        goToAndStay(el ?? heading.current, el ? 'center' : 'start')
    })

    // Go to a reply just posted, once its thread shows it; to its comment if the thread doesn't (it couldn't load).
    const [posted, setPosted] = useState(null)
    const shown = useRef(null)
    useEffect(() => {
        if (!posted || shown.current === posted) return
        const el = document.getElementById(`${id}-comment-${posted.id}`)
        if (!el && threads[posted.parent_id]?.loading) return
        shown.current = posted
        ;(el ?? document.getElementById(`${id}-comment-${posted.parent_id}`) ?? heading.current).focus()
    })

    const add = async (text) => {
        const saved = await post(text)
        setMessage('Comment posted.')
        setFocus({ id: saved.id })
    }

    const drop = async (comment, asAdmin) => {
        const { parent_id: parent } = comment
        const list = parent ? (threads[parent]?.replies ?? []) : comments
        const at = list.indexOf(comment)
        const next = list[at + 1] ?? list[at - 1]
        await remove(comment.id, asAdmin)
        setMessage(`${parent ? 'Reply' : 'Comment'} ${asAdmin ? 'removed' : 'deleted'}.`)
        setFocus({ id: next?.id ?? parent })
    }

    const actions = (comment) => ({
        reported: reported.has(comment.id),
        canModerate,
        onLike: () => toggleLike(comment),
        onReport: async () => {
            await report(comment.id)
            setMessage(`${comment.parent_id ? 'Reply' : 'Comment'} reported.`)
        },
        onRemove: () => drop(comment, true),
        onMuteChanged: (mute, text) => {
            authorMuted(comment.id, mute)
            setMessage(text)
        },
    })

    const item = (c, below) => (
        <CommentItem
            key={c.id}
            id={itemId(c.id)}
            comment={c}
            match={match}
            actions={actions(c)}
            onReply={async (text) => {
                setPosted(await reply(c.id, text))
                setMessage('Reply posted.')
            }}
            onEdit={async (text) => {
                await edit(c.id, text)
                setMessage(`${c.parent_id ? 'Reply' : 'Comment'} updated.`)
            }}
            onDelete={() => drop(c, false)}
            mutedUntil={mutedUntil}
        >
            {below}
        </CommentItem>
    )

    // The strip's place on the page, found as soon as this section is mounted (before the first paint).
    const [slot, setSlot] = useState(null)
    const findSlot = useCallback((el) => setSlot(el && document.getElementById('top-comments')), [])
    const [held] = useState(() => stripHeight(match.id))
    const holding = held > 0 && !comments && !error

    useEffect(() => {
        if (comments && !comments.length) rememberStripHeight(match.id, 0)
    }, [comments, match.id])

    return (
        <Card ref={findSlot} role="region" aria-labelledby={`${id}-title`} className="flex flex-col gap-5 p-5 sm:p-6">
            {slot &&
                holding &&
                createPortal(
                    <div data-lazy style={{ height: held }}>
                        <Skeleton className="h-full" />
                    </div>,
                    slot,
                )}
            {slot &&
                top.length > 0 &&
                createPortal(
                    <TopComments
                        comments={top}
                        total={total}
                        match={match}
                        onLike={toggleLike}
                        heading={topHeading}
                        onWrite={() => goTo(composer.current, 'center')}
                        onSeeAll={() => goTo(heading.current, 'start')}
                    />,
                    slot,
                )}
            <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                    <Eyebrow>Fan comments</Eyebrow>
                    <h2 id={`${id}-title`} ref={heading} tabIndex={-1} className="mt-1 scroll-mt-28 font-display text-xl font-semibold text-fi-strong">
                        All fan comments{total != null && ` · ${total}`}
                    </h2>
                </div>
                <Segmented
                    options={SORTS}
                    value={sort}
                    onChange={(value) => {
                        lastOld.current = null
                        if (value !== sort) setSort(value)
                    }}
                    label="Sort comments"
                />
            </div>

            <div className="flex gap-3">
                <PlayerAvatar name={name} photoUrl={user.avatarUrl} size="sm" className="max-sm:hidden" />
                <CommentForm
                    ref={composer}
                    label="Your opinion on this match (English or Bangla, up to 500 characters)"
                    placeholder="What did you think of the game?"
                    note={
                        <>
                            Posting as{' '}
                            <strong className="font-semibold text-fi-strong has-[img]:inline-block has-[img]:max-w-full has-[img]:pr-6">
                                {name}
                                <ClubLogo id={user.favoriteClub?.id} />
                            </strong>{' '}
                            · Be respectful. Comments are checked for abuse and spam, and can be reported.
                        </>
                    }
                    submitLabel="Post comment"
                    busyLabel="Posting…"
                    onSubmit={add}
                    mutedUntil={mutedUntil}
                />
            </div>

            <p role="status" className="sr-only">
                {message}
            </p>

            {(goneComment || goneReply) && !message && (
                <p className="text-sm text-fi-muted">That {goneComment ? 'comment' : 'reply'} is no longer there.</p>
            )}

            {!comments ? (
                error ? (
                    <ErrorState title="Couldn’t load the comments" error={{ message: commentError(error) }} onRetry={reload} className="border-0!" />
                ) : (
                    // data-lazy: the page tour doesn't wait for it.
                    <div data-lazy className="flex flex-col gap-3">
                        <Skeleton className="h-24" />
                        <Skeleton className="h-24" />
                    </div>
                )
            ) : (
                <>
                    {error && (
                        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-sm text-fi-loss">
                            {commentError(error)}
                            <Button onClick={reload}>Try again</Button>
                        </div>
                    )}
                    {comments.length === 0 ? (
                        <p className="text-sm text-fi-muted">No comments yet. Be the first.</p>
                    ) : (
                        <ul
                            aria-labelledby={`${id}-title`}
                            aria-busy={loading}
                            className={`flex flex-col gap-3 transition-opacity ${loading ? 'opacity-60' : ''}`}
                        >
                            {comments.map((c) =>
                                item(
                                    c,
                                    <ReplyThread comment={c} thread={threads[c.id]} onOpen={() => openThread(c.id)} onClose={() => closeThread(c.id)}>
                                        {threads[c.id]?.replies?.map((r) => item(r))}
                                    </ReplyThread>,
                                ),
                            )}
                        </ul>
                    )}
                    {hasMore && (
                        <Button
                            className="self-center"
                            disabled={loading}
                            onClick={() => {
                                lastOld.current = comments.at(-1).id
                                showMore()
                            }}
                        >
                            {loading ? 'Loading…' : 'Show more'}
                        </Button>
                    )}
                    {capped && <p className="text-center text-xs text-fi-muted">Showing the first {comments.length} comments.</p>}
                </>
            )}
        </Card>
    )
}

/** "All fan comments" on the scorecard, and "Top fan comments" in its TopCommentsSlot. The page is for signed-in users, and so is this. */
const CommentsSection = ({ match }) => {
    const auth = useContext(AuthContextObject)
    return auth?.user ? <Section match={match} user={auth.user} supabase={auth.supabase} /> : null
}

export default CommentsSection
