import React, { useId, useRef, useState } from 'react'
import { MUTE_LENGTHS, commentError } from '../../utils/comments'
import { Button } from '../football/ui'

/**
 * "Mute" for moderators: opens the three lengths, and asks before muting the comment's author.
 * `onMute(length)` throws if the server refuses; the reason shows here. `className` is for the buttons.
 */
const MuteAuthor = ({ comment, onMute, className = '' }) => {
    const id = useId()
    const toggle = useRef(null)
    const [open, setOpen] = useState(false)
    const [busy, setBusy] = useState(false)
    const [muted, setMuted] = useState(null) // the length just chosen
    const [failure, setFailure] = useState('')
    const name = comment.author_name

    const choose = async (length) => {
        const question = `Mute ${name} for ${length.label}? They can’t post or edit comments until then. This replaces any mute they have now.`
        if (!window.confirm(question)) return
        toggle.current.focus() // the pressed button goes away
        setOpen(false)
        setBusy(true)
        setMuted(null)
        try {
            await onMute(length)
            setMuted(length)
        } catch (error) {
            setFailure(commentError(error))
        } finally {
            setBusy(false)
        }
    }

    return (
        <>
            {/* aria-disabled, not disabled: it keeps the focus while muting. */}
            <Button
                ref={toggle}
                onClick={() => {
                    if (busy) return
                    setFailure('')
                    setOpen(!open)
                }}
                aria-expanded={open}
                aria-controls={open ? id : undefined}
                aria-disabled={busy || undefined}
                aria-label={`${busy ? 'Muting' : 'Mute'} ${name}`}
                className={className}
            >
                {busy ? 'Muting…' : 'Mute'}
            </Button>
            {open && (
                <div id={id} role="group" aria-label={`Mute ${name} for`} className="flex basis-full flex-wrap items-center gap-2">
                    <span className="text-xs text-fi-muted">Mute for</span>
                    {MUTE_LENGTHS.map((length) => (
                        <Button key={length.hours} onClick={() => choose(length)} className={className}>
                            {length.label}
                        </Button>
                    ))}
                </div>
            )}
            {muted && <p className="basis-full text-[13px] text-fi-muted">{`${name} is muted for ${muted.label}.`}</p>}
            {failure && (
                <p role="alert" className="basis-full text-[13px] text-fi-loss">
                    {failure}
                </p>
            )}
        </>
    )
}

export default MuteAuthor
