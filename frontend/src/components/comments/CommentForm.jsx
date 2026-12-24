import React, { useEffect, useId, useImperativeHandle, useRef, useState } from 'react'
import { useNow } from '../../hooks/useNow'
import { COMMENT_MAX, commentError, commentLength, mutedText, textLang } from '../../utils/comments'
import { Button } from '../football/ui'

/**
 * The text box for a new comment, or for changing one or replying (with `initial` and `onCancel`).
 * `onSubmit(text)` saves it; if that fails, the reason shows below and the text stays.
 * `mutedUntil`: when the user may post again, or null. Until then that shows below; the text stays, and can't be changed.
 * `ref` is the text box.
 */
const CommentForm = ({ label, placeholder, note, initial = '', submitLabel, busyLabel, onSubmit, onCancel, mutedUntil, ref }) => {
    const id = useId()
    const field = useRef(null)
    useImperativeHandle(ref, () => field.current)
    const [text, setText] = useState(initial)
    const [busy, setBusy] = useState(false)
    const [failure, setFailure] = useState('')
    const blocked = mutedText(mutedUntil, useNow())
    const editing = Boolean(onCancel)
    const length = commentLength(text)
    const tooLong = length > COMMENT_MAX
    const problem = tooLong ? `Comments can be at most ${COMMENT_MAX} characters.` : failure
    if (blocked && failure) setFailure('') // `blocked` says it now; the old reason mustn't come back when it ends

    useEffect(() => {
        if (!editing) return
        const end = field.current.value.length
        field.current.focus()
        field.current.setSelectionRange(end, end)
    }, [editing])

    const submit = async (e) => {
        e.preventDefault()
        if (busy || blocked || !length || tooLong) return
        setBusy(true)
        setFailure('')
        try {
            await onSubmit(text.trim())
            setText(initial)
        } catch (error) {
            setFailure(commentError(error))
            field.current?.focus()
        } finally {
            setBusy(false)
        }
    }

    return (
        <form onSubmit={submit} noValidate className="flex min-w-0 flex-1 flex-col gap-2">
            <label htmlFor={id} className={editing ? 'sr-only' : 'text-[13px] text-fi-muted'}>
                {label}
            </label>
            <textarea
                ref={field}
                id={id}
                rows={3}
                lang={textLang(text)}
                value={text}
                readOnly={busy || Boolean(blocked)}
                placeholder={placeholder}
                aria-invalid={Boolean(problem) && !blocked}
                aria-describedby={[note && `${id}-note`, (blocked || problem) && `${id}-problem`].filter(Boolean).join(' ') || undefined}
                onChange={(e) => {
                    setText(e.target.value)
                    setFailure('')
                }}
                className={`w-full resize-y rounded-xl border bg-fi-inset px-4 py-3 text-sm text-fi-strong placeholder:text-fi-muted focus:outline-none ${
                    problem && !blocked ? 'border-fi-loss focus:border-fi-loss' : 'border-fi-border focus:border-fi-accent'
                }`}
            />
            {(blocked || problem) && (
                <p id={`${id}-problem`} role={blocked ? undefined : 'alert'} className="text-[13px] text-fi-loss">
                    {blocked || problem}
                </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-fi-muted">
                <p id={`${id}-note`} className="min-w-0 flex-1 basis-60 break-words">
                    {note}
                </p>
                <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
                    <span className={`tabular-nums ${tooLong ? 'text-fi-loss' : ''}`}>
                        {length}/{COMMENT_MAX}
                    </span>
                    {editing && (
                        <Button onClick={onCancel} disabled={busy}>
                            Cancel
                        </Button>
                    )}
                    <Button type="submit" variant="primary" disabled={busy || Boolean(blocked) || !length || tooLong || (editing && text.trim() === initial.trim())}>
                        {busy ? busyLabel : submitLabel}
                    </Button>
                </div>
            </div>
        </form>
    )
}

export default CommentForm
