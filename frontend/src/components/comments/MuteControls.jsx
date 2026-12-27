import React, { useId, useRef, useState } from 'react'
import { useNow } from '../../hooks/useNow'
import { changeMute, endMute, muteAuthor } from '../../services/commentsApi'
import { muteMessageAuthor } from '../../services/communityApi'
import { DANGER_BUTTON, MUTE_LENGTHS, SUCCESS_BUTTON, commentError, timeLeft } from '../../utils/comments'
import { Button } from '../football/ui'
import { useConfirm } from '../useConfirm'

/**
 * For moderators: "Mute", with the three lengths and a question first, or "Unmute" while `mute` ({ id, muted_until },
 * or null) lasts. With a `commentId` or a `messageId` (in Community) it mutes the author; without one, for the list of muted
 * people, there is also "Change time". `onChanged(mute, message)` runs after each change, with the new mute or null. If the server refuses,
 * the reason shows here. `className` is for the buttons.
 */
const MuteControls = ({ name, mute, commentId, messageId, onChanged, className = '' }) => {
    const id = useId()
    const hasAuthor = Boolean(commentId || messageId)
    const now = useNow()
    const toggle = useRef(null) // the button that opens the lengths
    const [open, setOpen] = useState(false)
    const [busy, setBusy] = useState(null) // 'mute' or 'unmute'
    const [failure, setFailure] = useState('')
    const muted = !hasAuthor || Boolean(timeLeft(mute?.muted_until, now))
    const lengthsFor = hasAuthor ? `Mute ${name} for` : `Change ${name}’s mute to`

    const ask = useConfirm((label) => {
        if (!hasAuthor) return { title: `Change ${name}’s mute to ${label} from now?`, text: 'This replaces the time it has left.', action: 'Change mute' }
        if (muted) return null
        return { title: `Mute ${name} for ${label}?`, text: `They can’t ${messageId ? 'write messages or comments' : 'post or edit comments'} until then.`, action: 'Mute', danger: true }
    })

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

    const choose = async ({ hours, label }) => {
        if (!(await ask(label))) return
        toggle.current.focus() // the pressed button goes away
        setOpen(false)
        const request = () => (messageId ? muteMessageAuthor(messageId, hours) : commentId ? muteAuthor(commentId, hours) : changeMute(mute.id, hours))
        run('mute', request, `${name} is muted for ${label}.`)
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
                    ref={hasAuthor ? toggle : undefined}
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
            {!hasAuthor && (
                <Button {...openLengths} aria-label={`${busy === 'mute' ? 'Changing' : 'Change'} time for ${name}`} className={className}>
                    {busy === 'mute' ? 'Changing…' : 'Change time'}
                </Button>
            )}
            {open && (!hasAuthor || !muted) && (
                <div id={id} role="group" aria-label={lengthsFor} className="flex basis-full flex-wrap items-center gap-2">
                    <span className="text-xs text-fi-muted">{hasAuthor ? 'Mute for' : 'From now'}</span>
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
