import React, { useId } from 'react'
import { ChevronDown } from 'lucide-react'
import { SMALL_BUTTON, commentError, repliesText } from '../../utils/comments'
import { Button, Skeleton } from '../football/ui'

/**
 * "View n replies" under a comment, and the replies (`children`) once opened. `thread` is
 * { replies, loading, error, capped } while it is open: `replies` is null until they have loaded.
 */
const ReplyThread = ({ comment, thread, onOpen, onClose, children }) => {
    const id = useId()
    const open = Boolean(thread) && (!thread.replies || thread.replies.length > 0)
    if (!open && !comment.reply_count) return null
    const text = open ? 'Hide replies' : `View ${repliesText(comment.reply_count)}`

    return (
        // On phones it starts under the photo, so replies aren't squeezed.
        <div className="flex flex-col items-start gap-3 max-sm:-ml-13">
            <Button
                onClick={open ? onClose : onOpen}
                aria-expanded={open}
                aria-controls={open ? id : undefined}
                aria-label={`${text} to comment by ${comment.author_name}`}
                className={SMALL_BUTTON}
            >
                <ChevronDown className={`size-3.5 ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
                {text}
            </Button>
            {open && (
                <div id={id} className="flex w-full flex-col gap-3">
                    {thread.replies ? (
                        <>
                            {thread.capped && <p className="text-xs text-fi-muted">Showing the latest replies.</p>}
                            <ul aria-label={`Replies to ${comment.author_name}`} className="flex flex-col gap-3">
                                {children}
                            </ul>
                        </>
                    ) : thread.error ? (
                        <div role="alert" className="flex flex-wrap items-center gap-3 text-[13px] text-fi-loss">
                            {commentError(thread.error)}
                            <Button onClick={onOpen} className={SMALL_BUTTON}>
                                Try again
                            </Button>
                        </div>
                    ) : (
                        <div data-lazy>
                            <Skeleton className="h-20" />
                        </div>
                    )}
                </div>
            )}
        </div>
    )
}

export default ReplyThread
