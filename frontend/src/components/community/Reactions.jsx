import React, { useLayoutEffect, useRef, useState } from 'react'
import { SmilePlus, X } from 'lucide-react'
import { commentError } from '../../utils/comments'
import { REACTIONS } from './reactionList'

// 32 px high, and a little more for a finger, up to the next button: the usual 44 px (index.css) would cover it.
const BUTTON =
    'relative inline-flex h-8 shrink-0 items-center justify-center rounded-lg border text-fi-text after:absolute after:-inset-x-0.5 after:-inset-y-1 after:size-auto after:transform-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-fi-accent-light'
const PLAIN = 'border-fi-border bg-fi-surface hover:border-fi-accent/60'
const GIVEN = 'border-fi-accent bg-fi-accent/15 font-semibold'

const keepKeyboard = (e) => e.preventDefault() // a tap leaves the focus in the message box, so a phone's keyboard stays and nothing moves

/**
 * The reactions under a message, one per person: another one replaces it, the same one again takes it back. They are in a row that is there from the start: a first reaction doesn't move what is below. On the user's
 * own message only the numbers. On others' messages each is a button to give the same one or take it back; the first button turns
 * the row into the choice of all five. Without `canReact` only the user's own ones can be pressed, to take them back.
 */
const Reactions = ({ message, canReact, onReact }) => {
    const { reactions = {}, my_reactions: [own = null] = [], is_mine: mine, author_name: author } = message
    const [open, setOpen] = useState(false)
    const [wish, setWish] = useState(null) // { emoji }, null for none: shown at once, before the server has answered
    const [failure, setFailure] = useState('')
    const row = useRef(null)
    const pressed = useRef(null)
    const wanted = useRef(null) // the last wish, while an earlier one is on its way
    const chosen = wish ? wish.emoji : own

    const all = REACTIONS.map((r) => {
        const has = r.emoji === chosen
        return { ...r, has, count: Math.max(0, (reactions[r.emoji] ?? 0) + (has - (r.emoji === own))) }
    })
    const given = all.filter((r) => r.count > 0)

    // The pressed button may be gone. If the keyboard was on it, it goes on from here.
    useLayoutEffect(() => {
        if (!pressed.current) return
        if (document.activeElement === document.body) (row.current.querySelector(`[data-emoji="${pressed.current}"], [aria-expanded]`) ?? row.current).focus({ preventScroll: true })
        if (!wish) pressed.current = null
    }, [wish, open])

    const press = async ({ emoji, has }) => {
        const busy = wanted.current
        wanted.current = { emoji: has ? null : emoji }
        pressed.current = emoji
        setOpen(false)
        setFailure('')
        setWish(wanted.current)
        if (busy) return // the loop below goes on with this one, so that the last tap counts
        try {
            for (let given = own; given !== wanted.current.emoji; ) {
                const next = wanted.current.emoji
                await onReact(message.id, next ?? given, next !== null)
                given = next
            }
        } catch (error) {
            setFailure(commentError(error))
        } finally {
            wanted.current = null
            setWish(null)
        }
    }

    const chip = 'gap-1 px-1.5 text-xs tabular-nums'
    if (mine) {
        return (
            <div className="flex min-h-5 flex-wrap justify-end gap-2">
                {given.map((r) => (
                    <span key={r.emoji} role="img" aria-label={`${r.word}: ${r.count}`} className="inline-flex h-5 items-center gap-1 text-xs text-fi-text tabular-nums">
                        <span className="text-sm">{r.sign}</span> {r.count}
                    </span>
                ))}
            </div>
        )
    }
    const choice = canReact && (open || given.length < REACTIONS.length)
    return (
        <div className="ml-10 flex flex-col gap-1">
            <div
                ref={row}
                role="group"
                aria-label={`Reactions to ${author}’s message`}
                tabIndex={-1}
                onKeyDown={(e) => {
                    if (e.key !== 'Escape' || !open) return
                    pressed.current = 'none'
                    setOpen(false)
                }}
                className="flex min-h-8 flex-wrap items-center gap-1 outline-none"
            >
                {choice && (
                    <button
                        type="button"
                        aria-expanded={open}
                        aria-label={open ? 'Close the reactions' : `React to ${author}’s message`}
                        onMouseDown={keepKeyboard}
                        onClick={() => setOpen(!open)}
                        className={`${BUTTON} w-8 border-transparent text-fi-muted! hover:text-fi-strong!`}
                    >
                        {open ? <X className="size-4" aria-hidden="true" /> : <SmilePlus className="size-4" aria-hidden="true" />}
                    </button>
                )}
                {(open && canReact ? all : given).map((r) => (
                    <button
                        key={r.emoji}
                        type="button"
                        data-emoji={r.emoji}
                        aria-pressed={r.has}
                        aria-label={r.count ? `${r.word}: ${r.count}` : r.word}
                        disabled={!canReact && !r.has}
                        onMouseDown={keepKeyboard}
                        onClick={() => press(r)}
                        className={`${BUTTON} ${r.has ? GIVEN : PLAIN} ${open && canReact ? 'w-10 text-lg' : chip} disabled:hover:border-fi-border`}
                    >
                        <span aria-hidden="true" className={open && canReact ? '' : 'text-sm'}>
                            {r.sign}
                        </span>
                        {!(open && canReact) && r.count}
                    </button>
                ))}
            </div>
            {failure && (
                <p role="alert" className="text-[13px] text-fi-loss">
                    {failure}
                </p>
            )}
        </div>
    )
}

export default Reactions
