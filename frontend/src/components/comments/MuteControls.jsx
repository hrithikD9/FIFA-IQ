import React, { useId, useRef, useState } from 'react'
import { useNow } from '../../hooks/useNow'
import { changeMute, endMute, muteAuthor } from '../../services/commentsApi'
import { DANGER_BUTTON, MUTE_LENGTHS, SUCCESS_BUTTON, commentError, timeLeft } from '../../utils/comments'
import { Button } from '../football/ui'

/**
 * For moderators: "Mute", with the three lengths and a question first, or "Unmute" while `mute` ({ id, muted_until },
 * or null) lasts. With a `commentId` it mutes that comment's author; without one, for the list of muted people, there is
 * also "Change time". `onChanged(mute, message)` runs after each change, with the new mute or null. If the server refuses,
 * the reason shows here. `className` is for the buttons.
 */
const MuteControls = ({ name, mute, commentId, onChanged, className = '' }) => {
    const id = useId()
    const now = useNow()
    const toggle = useRef(null) // the button that opens the lengths
    const [open, setOpen] = useState(false)
    const [busy, setBusy] = useState(null) // 'mute' or 'unmute'
    const [failure, setFailure] = useState('')
    const muted = !commentId || Boolean(timeLeft(mute?.muted_until, now))
    const lengthsFor = commentId ? `Mute ${name} for` : `Change ${name}’s mute to`

    const run = async (action, request, message) => {
        setBusy(action)
        setFailure('')
        try {
            onChanged(await request(), message)
        } catch (error) {
            setFailure(commentError(error))
        } finally {
            setBusy(null)
        }
    }

    const choose = ({ hours, label }) => {
        const question = commentId
            ? `Mute ${name} for ${label}? They can’t post or edit comments until then.`
            : `Change ${name}’s mute to ${label} from now? This replaces the time it has left.`
        if (!window.confirm(question)) return
        toggle.current.focus() // the pressed button goes away
        setOpen(false)
        run('mute', () => (commentId ? muteAuthor(commentId, hours) : changeMute(mute.id, hours)), `${name} is muted for ${label}.`)
    }

    const unmute = () => {
        setOpen(false)
        run(
            'unmute',
            () =>
                endMute(mute.id).then(
                    () => null,
                    (error) => {
                        if (error?.status !== 404) throw error // 404: it is over already
                        return null
                    },
                ),
            `${name} can comment again.`,
        )
    }

    const openLengths = {
        ref: toggle,
        onClick: () => {
            if (busy) return
            setFailure('')
            setOpen(!open)
        },
        'aria-expanded': open,
        'aria-controls': open ? id : undefined,
        // aria-disabled, not disabled: it keeps the focus while saving.
        'aria-disabled': Boolean(busy) || undefined,
    }

    return (
        <>
            {/* One button for both, so it keeps the focus when it changes. */}
            {muted ? (
                <Button
                    key="toggle"
                    ref={commentId ? toggle : undefined}
                    onClick={() => busy || unmute()}
                    aria-disabled={Boolean(busy) || undefined}
                    aria-label={`${busy === 'unmute' ? 'Unmuting' : 'Unmute'} ${name}`}
                    className={`${className} ${SUCCESS_BUTTON}`}
                >
                    {busy === 'unmute' ? 'Unmuting…' : 'Unmute'}
                </Button>
            ) : (
                <Button key="toggle" {...openLengths} aria-label={`${busy ? 'Muting' : 'Mute'} ${name}`} className={`${className} ${DANGER_BUTTON}`}>
                    {busy ? 'Muting…' : 'Mute'}
                </Button>
            )}
            {!commentId && (
                <Button {...openLengths} aria-label={`${busy === 'mute' ? 'Changing' : 'Change'} time for ${name}`} className={className}>
                    {busy === 'mute' ? 'Changing…' : 'Change time'}
                </Button>
            )}
            {open && (!commentId || !muted) && (
                <div id={id} role="group" aria-label={lengthsFor} className="flex basis-full flex-wrap items-center gap-2">
                    <span className="text-xs text-fi-muted">{commentId ? 'Mute for' : 'From now'}</span>
                    {MUTE_LENGTHS.map((length) => (
                        <Button key={length.hours} onClick={() => choose(length)} className={className}>
                            {length.label}
                        </Button>
                    ))}
                </div>
            )}
            {failure && (
                <p role="alert" className="basis-full text-[13px] text-fi-loss">
                    {failure}
                </p>
            )}
        </>
    )
}

export default MuteControls
