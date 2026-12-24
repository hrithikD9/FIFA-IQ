import React, { useId, useState } from 'react'
import { Heart } from 'lucide-react'
import { commentError } from '../../utils/comments'
import { Button } from '../football/ui'

// Smaller than the page's buttons; `!` because these replace the shared button's own sizes and colours.
const SMALL = 'min-h-8! rounded-lg! px-3! text-xs!'
const LIKED = 'border-fi-accent/50! bg-fi-accent/15! text-fi-accent-light!'

/** Filled when you like it. On your own comment it does nothing; the tooltip says why, also on keyboard focus and tap. */
const LikeButton = ({ comment, showWord, onClick }) => {
    const id = useId()
    const { is_mine: mine, liked_by_me: liked, like_count: count, author_name: author } = comment
    const likes = `${count} ${count === 1 ? 'like' : 'likes'}`
    return (
        <span className="group relative inline-flex">
            {/* aria-disabled, not disabled: a disabled button can't be focused, so the reason couldn't be reached. */}
            <Button
                aria-pressed={liked}
                aria-disabled={mine || undefined}
                aria-describedby={mine ? id : undefined}
                aria-label={`${likes}. Like ${mine ? 'your comment' : `comment by ${author}`}`}
                onClick={mine ? undefined : onClick}
                className={`${SMALL} tabular-nums ${liked ? LIKED : ''} ${mine ? 'cursor-not-allowed text-fi-muted! hover:border-fi-border!' : ''}`}
            >
                <Heart className={`size-3.5 ${liked ? 'fill-current' : ''}`} aria-hidden="true" />
                {showWord ? likes : count}
            </Button>
            {mine && (
                <span
                    id={id}
                    role="tooltip"
                    className="pointer-events-none absolute bottom-full left-0 z-10 mb-1.5 hidden w-max max-w-52 rounded-lg border border-fi-border bg-fi-surface px-2.5 py-1.5 text-xs text-fi-text shadow-lg group-focus-within:block group-hover:block"
                >
                    You can't like your own comment.
                </span>
            )}
        </span>
    )
}

/**
 * The buttons under a comment: Like, Report (other people's), Edit and Delete (your own, where
 * `onEdit` / `onDelete` are given) and Remove (admins, other people's). Each handler throws if it fails; the reason shows here.
 */
const CommentActions = ({ comment, reported, isAdmin, showWord = false, onLike, onReport, onRemove, onEdit, onDelete, editButton }) => {
    const [busy, setBusy] = useState(null) // 'report', 'delete' or 'remove'
    const [failure, setFailure] = useState('')
    const by = `comment by ${comment.author_name}`
    const reportText = reported ? 'Reported' : busy === 'report' ? 'Reporting…' : 'Report'

    const run = async (action, name = null, question = null) => {
        if (question && !window.confirm(question)) return
        setBusy(name)
        setFailure('')
        try {
            await action()
        } catch (error) {
            setFailure(commentError(error))
        } finally {
            setBusy(null)
        }
    }

    return (
        <>
            {failure && (
                <p role="alert" className="text-[13px] text-fi-loss">
                    {failure}
                </p>
            )}
            <div className="flex flex-wrap gap-2">
                <LikeButton comment={comment} showWord={showWord} onClick={() => run(onLike)} />
                {!comment.is_mine && (
                    <Button
                        onClick={() => run(onReport, 'report', 'Report this comment to the admins?')}
                        disabled={reported || Boolean(busy)}
                        aria-label={`${reportText} ${by}`}
                        className={SMALL}
                    >
                        {reportText}
                    </Button>
                )}
                {comment.is_mine && onEdit && (
                    <Button ref={editButton} onClick={onEdit} disabled={Boolean(busy)} aria-label="Edit your comment" className={SMALL}>
                        Edit
                    </Button>
                )}
                {comment.is_mine && onDelete && (
                    <Button
                        onClick={() => run(onDelete, 'delete', 'Delete this comment? This can’t be undone.')}
                        disabled={Boolean(busy)}
                        aria-label="Delete your comment"
                        className={SMALL}
                    >
                        {busy === 'delete' ? 'Deleting…' : 'Delete'}
                    </Button>
                )}
                {isAdmin && !comment.is_mine && (
                    <Button
                        onClick={() => run(onRemove, 'remove', 'Remove this comment for everyone? This can’t be undone.')}
                        disabled={Boolean(busy)}
                        aria-label={`Remove ${by}`}
                        className={`${SMALL} text-fi-loss!`}
                    >
                        {busy === 'remove' ? 'Removing…' : 'Remove'}
                    </Button>
                )}
            </div>
        </>
    )
}

export default CommentActions
