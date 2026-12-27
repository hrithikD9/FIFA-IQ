import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useNow } from '../../hooks/useNow'
import { usePeople } from '../../hooks/usePeople'
import { commentError, commentLength, mutedText, textLang } from '../../utils/comments'
import { MOST_MENTIONS, afterEdit, lookingFor, matching, toSend, withMention } from '../../utils/mentions'
import { Button } from '../football/ui'
import MentionList from './MentionList'

const MAX = 300
const EMPTY = { text: '', mentions: [] }

const onTouch = () => window.matchMedia?.('(pointer: coarse)').matches ?? false

/** The message box. With `canMention`, "@" opens the list of people. If `onSend(text, keys)` fails, the reason shows and the text stays. `onType()`: something was typed. `mutedUntil`: see CommentForm. `autoFocus`: the user just joined. */
const MessageForm = ({ roomId, roomName, canMention, onSend, onType, mutedUntil, autoFocus }) => {
    const id = useId()
    const field = useRef(null)
    const [draft, setDraft] = useState(EMPTY) // see utils/mentions.js
    const { text, mentions } = draft
    const [wanted, setWanted] = useState(null) // the person they look for: { start, query, active, closed }
    const { people, failed, load } = usePeople(roomId)
    const caretTo = useRef(null)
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

    useLayoutEffect(() => {
        if (caretTo.current !== null) field.current.setSelectionRange(caretTo.current, caretTo.current)
        caretTo.current = null
    }, [draft])

    const full = mentions.length >= MOST_MENTIONS
    const found = wanted && !wanted.closed && !blocked ? matching(people ?? [], wanted.query).slice(0, 20) : []
    // Nothing to choose from: it says why, but only until they go on typing.
    const why = full ? `You can mention ${MOST_MENTIONS} people in a message.` : failed && !people ? 'Couldn’t load the names. Type @ again to retry.' : people?.length === 0 && 'Nobody else has written here in the last 30 days.'
    const note = wanted && !wanted.closed && !blocked && !wanted.query && why
    const choosing = !full && found.length > 0
    const active = Math.min(wanted?.active ?? 0, found.length - 1)

    /** After typing, and after moving the caret. */
    const look = (now, caret) => {
        const next = canMention ? lookingFor(now.text, caret, now.mentions) : null
        if (next && !wanted) load()
        setWanted((w) => next && { ...next, active: w?.query === next.query ? w.active : 0, closed: Boolean(w?.closed && w.start === next.start) })
    }
    const choose = (person) => {
        const { caret, ...next } = withMention(draft, wanted.start, wanted.start + wanted.query.length + 1, person)
        caretTo.current = caret
        setDraft(next)
        setWanted(null)
    }

    const submit = async (e) => {
        e.preventDefault()
        if (busy || blocked || !length || tooLong) return
        setBusy(true)
        setFailure('')
        try {
            const { body, keys } = toSend(draft)
            await onSend(body, keys)
            setDraft((now) => (now === draft ? EMPTY : now)) // not what was written meanwhile
        } catch (error) {
            setFailure(commentError(error))
        } finally {
            setBusy(false)
        }
    }

    const onList = {
        ArrowDown: () => setWanted({ ...wanted, active: (active + 1) % found.length }),
        ArrowUp: () => setWanted({ ...wanted, active: (active - 1 + found.length) % found.length }),
        Enter: () => choose(found[active]),
        Tab: () => choose(found[active]),
    }

    // On a touch keyboard Enter is for a new line. While a word is being composed (Bangla keyboards), it only ends that.
    const onKeyDown = (e) => {
        if ((choosing || note) && e.key === 'Escape') {
            e.stopPropagation()
            return setWanted({ ...wanted, closed: true })
        }
        if (choosing && onList[e.key] && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            return onList[e.key]()
        }
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !onTouch()) submit(e)
    }

    return (
        <form onSubmit={submit} noValidate className="relative flex flex-col gap-1.5">
            {(choosing || note) && <MentionList id={`${id}-people`} people={found} active={active} note={note} onChoose={choose} />}
            <p role="status" className="sr-only">
                {choosing ? `${found.length} ${found.length === 1 ? 'person' : 'people'} to mention. Up and down to choose, Enter to take.` : note}
            </p>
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
                    aria-autocomplete={canMention ? 'list' : undefined}
                    aria-controls={choosing ? `${id}-people` : undefined}
                    aria-activedescendant={choosing ? `${id}-people-${active}` : undefined}
                    onSelect={(e) => look(draft, e.target.selectionStart)}
                    onBlur={() => setWanted(null)}
                    onChange={(e) => {
                        const { value, selectionStart: caret } = e.target
                        const next = { text: value, mentions: afterEdit(mentions, text, value, caret) }
                        setDraft(next)
                        look(next, caret)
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
                <span className="pointer-coarse:hidden">Enter sends, Shift + Enter starts a new line{canMention && ', @ mentions someone'}</span>
                <span id={`${id}-count`} className={`ml-auto tabular-nums ${tooLong ? 'text-fi-loss' : ''}`}>
                    {length}/{MAX}
                </span>
            </div>
        </form>
    )
}

export default MessageForm
