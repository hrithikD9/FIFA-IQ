import React, { useEffect, useId, useRef, useState } from 'react'
import { useNow } from '../../hooks/useNow'
import { commentError, commentLength, mutedText, textLang } from '../../utils/comments'
import { Button } from '../football/ui'

const MAX = 300

const onTouch = () => window.matchMedia?.('(pointer: coarse)').matches ?? false

/** The message box. If `onSend(text)` fails, the reason shows and the text stays. `onType()`: something was typed. `mutedUntil`: see CommentForm. `autoFocus`: the user just joined. */
const MessageForm = ({ roomName, onSend, onType, mutedUntil, autoFocus }) => {
    const id = useId()
    const field = useRef(null)
    const [text, setText] = useState('')
    const [busy, setBusy] = useState(false)
    const [failure, setFailure] = useState('')
    const blocked = mutedText(mutedUntil, useNow())
    const length = commentLength(text)
    const tooLong = length > MAX
    const problem = tooLong ? `Messages can be at most ${MAX} characters.` : failure
    if (blocked && failure) setFailure('') // `blocked` says it now

    useEffect(() => {
        if (autoFocus) field.current.focus()
    }, [autoFocus])

    const submit = async (e) => {
        e.preventDefault()
        if (busy || blocked || !length || tooLong) return
        setBusy(true)
        setFailure('')
        try {
            await onSend(text.trim())
            setText((now) => (now === text ? '' : now)) // not what was written meanwhile
        } catch (error) {
            setFailure(commentError(error))
        } finally {
            setBusy(false)
        }
    }

    // On a touch keyboard Enter is for a new line. While a word is being composed (Bangla keyboards), it only ends that.
    const onKeyDown = (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !onTouch()) submit(e)
    }

    return (
        <form onSubmit={submit} noValidate className="flex flex-col gap-1.5">
            {(blocked || problem) && (
                <p id={`${id}-problem`} role={blocked ? undefined : 'alert'} className="text-[13px] text-fi-loss">
                    {blocked || problem}
                </p>
            )}
            <div className="flex items-end gap-2">
                <textarea
                    ref={field}
                    rows={1}
                    lang={textLang(text)}
                    value={text}
                    readOnly={Boolean(blocked)}
                    placeholder={`Write a message to ${roomName}`}
                    aria-label={`Message to ${roomName}`}
                    aria-invalid={Boolean(problem) && !blocked}
                    aria-describedby={[`${id}-count`, (blocked || problem) && `${id}-problem`].filter(Boolean).join(' ')}
                    onChange={(e) => {
                        setText(e.target.value)
                        setFailure('')
                        if (e.target.value.trim()) onType()
                    }}
                    onKeyDown={onKeyDown}
                    className={`field-sizing-content max-h-32 min-h-11 min-w-0 flex-1 resize-none rounded-xl border bg-fi-inset px-3.5 py-2.5 text-sm text-fi-strong placeholder:text-fi-muted focus:outline-none ${
                        problem && !blocked ? 'border-fi-loss' : 'border-fi-border focus:border-fi-accent'
                    }`}
                />
                {/* Pressing it leaves the focus in the box, so a phone's keyboard stays open. */}
                <Button type="submit" variant="primary" onMouseDown={(e) => e.preventDefault()} disabled={busy || Boolean(blocked) || !length || tooLong}>
                    {busy ? 'Sending…' : 'Send'}
                </Button>
            </div>
            <div className="flex justify-between gap-3 text-xs text-fi-muted">
                <span className="pointer-coarse:hidden">Enter sends, Shift + Enter starts a new line</span>
                <span id={`${id}-count`} className={`ml-auto tabular-nums ${tooLong ? 'text-fi-loss' : ''}`}>
                    {length}/{MAX}
                </span>
            </div>
        </form>
    )
}

export default MessageForm
