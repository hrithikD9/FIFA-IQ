import React, { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Plus, SmilePlus, X } from 'lucide-react'
import { commentError } from '../../utils/comments'
import { EMOJI_FONT, MOST_SHOWN, REACTIONS, listed, serverName } from './reactionList'

// 32 px high, and a little more for a finger, up to the next button: the usual 44 px (index.css) would cover it.
const BUTTON =
    'relative inline-flex h-8 shrink-0 items-center justify-center rounded-lg border text-fi-text after:absolute after:-inset-x-0.5 after:-inset-y-1 after:size-auto after:transform-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-fi-accent-light'
const PLAIN = 'border-fi-border bg-fi-surface hover:border-fi-accent/60'
const GIVEN = 'border-fi-accent bg-fi-accent/15 font-semibold'

const keepKeyboard = (e) => e.preventDefault() // a tap leaves the focus in the message box, so a phone's keyboard stays and nothing moves

const NONE_LEFT_OUT = []

/**
 * The reactions under a message, one per person: another one replaces it, the same one again takes it back. They are in a row that is there from the start: a first reaction doesn't move what is below. On the user's
 * own message only the numbers. On others' messages each is a button to give the same one or take it back; the first button opens
 * the five quick ones over the row, and "+" there the box with all emoji, without `leftOut`. Without `canReact` only the user's own ones can be pressed, to take them back.
 */
const Reactions = ({ message, canReact, leftOut = NONE_LEFT_OUT, onReact }) => {
    const { reactions = {}, my_reactions: [own = null] = [], is_mine: mine, author_name: author } = message
    const [open, setOpen] = useState(false)
    const [everything, setEverything] = useState(false) // also those that are too many to show
    const [box, setBox] = useState(null) // the box with all emoji, while it is open: { Box, beside }
    const [loading, setLoading] = useState(false)
    const [wish, setWish] = useState(null) // { emoji }, null for none: shown at once, before the server has answered
    const [failure, setFailure] = useState('')
    const row = useRef(null)
    const pressed = useRef(null)
    const wanted = useRef(null) // the last wish, while an earlier one is on its way
    const chosen = wish ? wish.emoji : own

    const counts = { ...reactions }
    if (chosen !== own) {
        if (own) counts[own] = (counts[own] ?? 0) - 1
        if (chosen) counts[chosen] = Math.max(0, counts[chosen] ?? 0) + 1
    }
    const { given, more } = listed(counts, chosen, everything ? Infinity : MOST_SHOWN)

    // The pressed button may be gone. If the keyboard was on it, it goes on from here.
    useLayoutEffect(() => {
        if (!pressed.current) return
        const find = (selector) => row.current.querySelector(selector)
        if (document.activeElement === document.body) (find(`[data-given="${pressed.current}"]`) ?? find('[aria-expanded]') ?? row.current).focus({ preventScroll: true })
        if (!wish) pressed.current = null
    }, [wish, open])

    const press = async (emoji) => {
        const busy = wanted.current
        wanted.current = { emoji: emoji === chosen ? null : emoji }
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

    const openBox = async () => {
        setLoading(true)
        setFailure('')
        try {
            const { default: Box } = await import('./EmojiBox')
            setBox({ Box, beside: row.current.getBoundingClientRect() })
        } catch {
            setFailure('Couldn’t load the emoji. Check your connection, or refresh the page.')
        } finally {
            setLoading(false)
        }
    }

    const restButton = (className) =>
        (more.length > 0 || everything) && (
            <button
                type="button"
                aria-expanded={everything}
                aria-label={everything ? 'Show fewer reactions' : `Show ${more.length} more reactions`}
                onMouseDown={keepKeyboard}
                onClick={() => setEverything(!everything)}
                className={className}
            >
                {everything ? 'Fewer' : `+${more.length}`}
            </button>
        )
    if (mine) {
        return (
            <div className="flex min-h-5 max-w-full flex-wrap justify-end gap-2 pl-6">
                {given.map((r) => (
                    <span key={r.emoji} role="img" aria-label={`${r.word}: ${r.count}`} className="inline-flex h-5 items-center gap-1 text-xs text-fi-text tabular-nums">
                        <span className="text-sm" style={EMOJI_FONT}>
                            {r.sign}
                        </span>{' '}
                        {r.count}
                    </span>
                ))}
                {restButton('h-5 text-xs font-semibold text-fi-muted hover:text-fi-strong')}
            </div>
        )
    }
    const choice = open && canReact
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
                className="relative flex min-h-8 flex-wrap items-center gap-1 outline-none"
            >
                {canReact && (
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
                {choice && (
                    // Over the row, so that nothing moves.
                    <div className="absolute -top-[3px] left-9 z-10 flex gap-0.5 rounded-xl border border-fi-border bg-fi-surface p-0.5 shadow-lg">
                        {REACTIONS.map((r) => (
                            <button
                                key={r.emoji}
                                type="button"
                                aria-pressed={r.emoji === chosen}
                                aria-label={r.word}
                                onMouseDown={keepKeyboard}
                                onClick={() => press(r.emoji)}
                                style={EMOJI_FONT}
                                className={`${BUTTON} w-9 text-lg sm:w-10 ${r.emoji === chosen ? GIVEN : PLAIN}`}
                            >
                                {r.sign}
                            </button>
                        ))}
                        <button
                            type="button"
                            aria-label="All emoji"
                            title="All emoji"
                            aria-haspopup="dialog"
                            aria-disabled={loading || undefined}
                            onMouseDown={keepKeyboard}
                            onClick={() => !loading && openBox()}
                            className={`${BUTTON} w-9 sm:w-10 ${PLAIN}`}
                        >
                            <Plus className={`size-4 ${loading ? 'animate-pulse' : ''}`} aria-hidden="true" />
                        </button>
                    </div>
                )}
                <div inert={choice} className="contents">
                    {given.map((r) => (
                        <button
                            key={r.emoji}
                            type="button"
                            data-given={r.emoji}
                            aria-pressed={r.has}
                            aria-label={`${r.word}: ${r.count}`}
                            disabled={!canReact && !r.has}
                            onMouseDown={keepKeyboard}
                            onClick={() => press(r.emoji)}
                            className={`${BUTTON} ${r.has ? GIVEN : PLAIN} gap-1 px-1.5 text-xs tabular-nums disabled:hover:border-fi-border`}
                        >
                            <span aria-hidden="true" className="text-sm" style={EMOJI_FONT}>
                                {r.sign}
                            </span>
                            {r.count}
                        </button>
                    ))}
                    {restButton(`${BUTTON} ${PLAIN} px-2 text-xs text-fi-muted!`)}
                </div>
            </div>
            {failure && (
                <p role="alert" className="text-[13px] text-fi-loss">
                    {failure}
                </p>
            )}
            {box &&
                createPortal(
                    <box.Box
                        beside={box.beside}
                        leftOut={leftOut}
                        onClose={() => setBox(null)}
                        onPick={(sign) => {
                            const emoji = serverName(sign)
                            if (emoji !== chosen) press(emoji) // here the same one again isn't meant to take it back
                            else setOpen(false)
                        }}
                    />,
                    document.body, // outside the room, so that it doesn't wear the room's colours
                )}
        </div>
    )
}

export default Reactions
