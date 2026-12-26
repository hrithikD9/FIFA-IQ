import React, { useRef, useState } from 'react'
import { useNow } from '../../hooks/useNow'
import { fanTag, textLang } from '../../utils/comments'
import { timeAgo } from '../../utils/football'
import { localDateTime } from '../../utils/time'
import FanCard from '../fans/FanCard'
import { FanName, FanPhoto } from '../fans/FanName'
import { Pill } from '../football/ui'
import ClubLogo from './ClubLogo'
import CommentActions from './CommentActions'
import CommentForm from './CommentForm'
import HiddenPill from './HiddenPill'

/**
 * One comment or reply, with its buttons (`actions`); your own can be edited in place, and "Reply" opens
 * a box below. `mutedUntil`: see CommentForm. `children` go under that. Focusable, so focus can move to it.
 */
const CommentItem = ({ comment, match, id, actions, onReply, onEdit, onDelete, mutedUntil, children }) => {
    const now = useNow()
    const editButton = useRef(null)
    const [editing, setEditing] = useState(false)
    const replyButton = useRef(null)
    const replyBox = useRef(null)
    const [replying, setReplying] = useState(false)
    const [cardOpen, setCardOpen] = useState(false)
    const openCard = () => setCardOpen(true)
    const tag = fanTag(match, comment.fan_team_id)

    const closeEditor = () => {
        setEditing(false)
        setTimeout(() => editButton.current?.focus()) // once the button is back
    }

    return (
        <li id={id} tabIndex={-1} className="flex scroll-mt-28 gap-3 rounded-xl border border-fi-border p-4">
            <FanPhoto onOpen={openCard} name={comment.author_name} photoUrl={comment.author_avatar} size="sm" />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <FanName onOpen={openCard} className="min-w-0 text-sm font-semibold break-words text-fi-strong has-[img]:pr-6">
                        {comment.author_name}
                        <ClubLogo id={comment.author_club_id} />
                    </FanName>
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
                        mutedUntil={mutedUntil}
                    />
                ) : (
                    <p lang={textLang(comment.body)} className="text-sm leading-relaxed break-words whitespace-pre-line text-fi-text">
                        {comment.body}
                    </p>
                )}
                {!editing && (
                    <CommentActions
                        {...actions}
                        comment={comment}
                        replyButton={replyButton}
                        replying={replying}
                        onReply={() => (replying ? replyBox.current.focus() : setReplying(true))}
                        editButton={editButton}
                        onEdit={() => setEditing(true)}
                        onDelete={onDelete}
                    />
                )}
                {replying && (
                    // On phones it starts under the photo, as the replies do.
                    <div className="flex max-sm:-ml-13">
                        <CommentForm
                            ref={replyBox}
                            label={`Your reply to ${comment.author_name}`}
                            placeholder="Write a reply"
                            initial={comment.parent_id ? `@${comment.author_name} ` : ''}
                            submitLabel="Post reply"
                            busyLabel="Posting…"
                            onSubmit={async (text) => {
                                await onReply(text)
                                setReplying(false)
                            }}
                            onCancel={() => {
                                setReplying(false)
                                replyButton.current?.focus()
                            }}
                            mutedUntil={mutedUntil}
                        />
                    </div>
                )}
                {children}
            </div>
            {cardOpen && <FanCard commentId={comment.id} onClose={() => setCardOpen(false)} />}
        </li>
    )
}

export default CommentItem
