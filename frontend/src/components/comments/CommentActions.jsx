import React, { useId, useState } from 'react'
import { Heart } from 'lucide-react'
import { SMALL_BUTTON as SMALL, commentError, withReplies } from '../../utils/comments'
import { Button } from '../football/ui'
import { useConfirm } from '../useConfirm'
import MuteControls from './MuteControls'

// `!` because these replace the shared button's own colours.
const LIKED = 'border-fi-accent/50! bg-fi-accent/15! text-fi-accent-light!'

/** Filled when you like it. On your own comment it does nothing; the tooltip says why, also on keyboard focus and tap. */
const LikeButton = ({ comment, showWord, onClick }) => {
    const id = useId()
    const { is_mine: mine, liked_by_me: liked, like_count: count, author_name: author } = comment
    const noun = comment.parent_id ? 'reply' : 'comment'
    const likes = `${count} ${count === 1 ? 'like' : 'likes'}`
    return (
        <span className="group relative inline-flex">
            {/* aria-disabled, not disabled: a disabled button can't be focused, so the reason couldn't be reached. */}
            <Button
                aria-pressed={liked}
                aria-disabled={mine || undefined}
                aria-describedby={mine ? id : undefined}
                aria-label={`${likes}. Like ${mine ? `your ${noun}` : `${noun} by ${author}`}`}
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
                    You can't like your own {noun}.
                </span>
            )}
        </span>
    )
}

/**
 * The buttons under a comment: Like, Reply (where `onReply` is given), Report (other people's, where `onReport` is given), Edit and Delete (your own, where
 * `onEdit` / `onDelete` are given), Remove and Mute or Unmute (moderators, other people's). Each handler throws if it fails; the reason shows here.
 * `onMuteChanged`: see MuteControls.
 */
const CommentActions = ({ comment, reported, canModerate, showWord = false, onLike, onReport, onRemove, onMuteChanged, onReply, replying, onEdit, onDelete, editButton, replyButton }) => {
    const [busy, setBusy] = useState(null) // 'report', 'delete' or 'remove'
    const [failure, setFailure] = useState('')
    const noun = comment.parent_id ? 'reply' : 'comment'
    const by = `${noun} by ${comment.author_name}`
    const reportText = reported ? 'Reported' : busy === 'report' ? 'Reporting…' : 'Report'

    const forever = (action) => ({ title: `${action} this ${withReplies(comment)}${action === 'Remove' ? ' for everyone' : ''}?`, text: 'This can’t be undone.', action, danger: true })
    const ask = useConfirm((name) => {
        const question = {
            report: !reported && onReport && { title: `Report this ${noun} to the admins?`, action: 'Report' },
            delete: onDelete && forever('Delete'),
            remove: canModerate && forever('Remove'),
        }[name]
        return question ? { ...question, about: comment.body } : null
    })

    const run = async (action, name = null) => {
        if (name && !(await ask(name))) return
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
                {onReply && (
                    <Button
                        ref={replyButton}
                        onClick={onReply}
                        aria-expanded={replying}
                        aria-label={`Reply to ${comment.is_mine ? `your ${noun}` : by}`}
                        className={SMALL}
                    >
                        Reply
                    </Button>
                )}
                {!comment.is_mine && onReport && (
                    <Button
                        onClick={() => run(onReport, 'report')}
                        disabled={reported || Boolean(busy)}
                        aria-label={`${reportText} ${by}`}
                        className={SMALL}
                    >
                        {reportText}
                    </Button>
                )}
                {comment.is_mine && onEdit && (
                    <Button ref={editButton} onClick={onEdit} disabled={Boolean(busy)} aria-label={`Edit your ${noun}`} className={SMALL}>
                        Edit
                    </Button>
                )}
                {comment.is_mine && onDelete && (
                    <Button
                        onClick={() => run(onDelete, 'delete')}
                        disabled={Boolean(busy)}
                        aria-label={`Delete your ${noun}`}
                        className={SMALL}
                    >
                        {busy === 'delete' ? 'Deleting…' : 'Delete'}
                    </Button>
                )}
                {canModerate && !comment.is_mine && (
                    <Button
                        onClick={() => run(onRemove, 'remove')}
                        disabled={Boolean(busy)}
                        aria-label={`Remove ${by}`}
                        className={`${SMALL} text-fi-loss!`}
                    >
                        {busy === 'remove' ? 'Removing…' : 'Remove'}
                    </Button>
                )}
                {canModerate && !comment.is_mine && (
                    <MuteControls name={comment.author_name} mute={comment.author_mute} commentId={comment.id} onChanged={onMuteChanged} className={SMALL} />
                )}
            </div>
        </>
    )
}

export default CommentActions
