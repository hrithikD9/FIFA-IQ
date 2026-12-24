import React, { useRef, useState } from 'react'
import { useNow } from '../../hooks/useNow'
import { commentError, fanTag, textLang } from '../../utils/comments'
import { timeAgo } from '../../utils/football'
import { localDateTime } from '../../utils/time'
import { Button, Pill, PlayerAvatar } from '../football/ui'
import CommentForm from './CommentForm'

// Smaller than the page's buttons; `!` because these replace the shared button's own sizes.
const SMALL = 'min-h-8! rounded-lg! px-3! text-xs!'

/** One comment. On your own: Edit (in place) and Delete (asks first). Focusable, so focus can move to it. */
const CommentItem = ({ comment, match, id, onEdit, onDelete }) => {
    const now = useNow()
    const editButton = useRef(null)
    const [editing, setEditing] = useState(false)
    const [deleting, setDeleting] = useState(false)
    const [failure, setFailure] = useState('')
    const tag = fanTag(match, comment.fan_team_id)

    const closeEditor = () => {
        setEditing(false)
        setTimeout(() => editButton.current?.focus()) // once the button is back
    }

    const remove = async () => {
        if (!window.confirm('Delete this comment? This can’t be undone.')) return
        setDeleting(true)
        setFailure('')
        try {
            await onDelete()
        } catch (error) {
            setFailure(commentError(error))
            setDeleting(false)
        }
    }

    return (
        <li id={id} tabIndex={-1} className="flex scroll-mt-28 gap-3 rounded-xl border border-fi-border p-4">
            <PlayerAvatar name={comment.author_name} photoUrl={comment.author_avatar} size="sm" />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="min-w-0 text-sm font-semibold break-words text-fi-strong">{comment.author_name}</span>
                    <Pill tone={tag.tone}>{tag.label}</Pill>
                    <span className="text-xs text-fi-muted">
                        <time dateTime={comment.created_at} title={localDateTime(comment.created_at)}>
                            {timeAgo(comment.created_at, now)}
                        </time>
                        {comment.edited_at && ' · edited'}
                    </span>
                </div>
                {editing ? (
                    <CommentForm
                        label="Edit your comment"
                        initial={comment.body}
                        submitLabel="Save"
                        busyLabel="Saving…"
                        onSubmit={async (text) => {
                            await onEdit(text)
                            closeEditor()
                        }}
                        onCancel={closeEditor}
                    />
                ) : (
                    <p lang={textLang(comment.body)} className="text-sm leading-relaxed break-words whitespace-pre-line text-fi-text">
                        {comment.body}
                    </p>
                )}
                {failure && (
                    <p role="alert" className="text-[13px] text-fi-loss">
                        {failure}
                    </p>
                )}
                {comment.is_mine && !editing && (
                    <div className="flex flex-wrap gap-2">
                        <Button ref={editButton} onClick={() => setEditing(true)} disabled={deleting} aria-label="Edit your comment" className={SMALL}>
                            Edit
                        </Button>
                        <Button onClick={remove} disabled={deleting} aria-label="Delete your comment" className={SMALL}>
                            {deleting ? 'Deleting…' : 'Delete'}
                        </Button>
                    </div>
                )}
            </div>
        </li>
    )
}

export default CommentItem
