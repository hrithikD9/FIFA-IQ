import React, { useRef, useState } from 'react'
import { useNow } from '../../hooks/useNow'
import { fanTag, textLang } from '../../utils/comments'
import { timeAgo } from '../../utils/football'
import { localDateTime } from '../../utils/time'
import { Pill, PlayerAvatar } from '../football/ui'
import CommentActions from './CommentActions'
import CommentForm from './CommentForm'
import HiddenPill from './HiddenPill'

/** One comment or reply, with its buttons (`actions`); your own can be edited in place. `children` go below. Focusable, so focus can move to it. */
const CommentItem = ({ comment, match, id, actions, onEdit, onDelete, children }) => {
    const now = useNow()
    const editButton = useRef(null)
    const [editing, setEditing] = useState(false)
    const tag = fanTag(match, comment.fan_team_id)

    const closeEditor = () => {
        setEditing(false)
        setTimeout(() => editButton.current?.focus()) // once the button is back
    }

    return (
        <li id={id} tabIndex={-1} className="flex scroll-mt-28 gap-3 rounded-xl border border-fi-border p-4">
            <PlayerAvatar name={comment.author_name} photoUrl={comment.author_avatar} size="sm" />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="min-w-0 text-sm font-semibold break-words text-fi-strong">{comment.author_name}</span>
                    <Pill tone={tag.tone}>{tag.label}</Pill>
                    {comment.hidden_reports != null && <HiddenPill reports={comment.hidden_reports} />}
                    <span className="text-xs text-fi-muted">
                        <time dateTime={comment.created_at} title={localDateTime(comment.created_at)}>
                            {timeAgo(comment.created_at, now)}
                        </time>
                        {comment.edited_at && ' · edited'}
                    </span>
                </div>
                {editing ? (
                    <CommentForm
                        label={`Edit your ${comment.parent_id ? 'reply' : 'comment'}`}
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
                {!editing && (
                    <CommentActions {...actions} comment={comment} editButton={editButton} onEdit={() => setEditing(true)} onDelete={onDelete} />
                )}
                {children}
            </div>
        </li>
    )
}

export default CommentItem
