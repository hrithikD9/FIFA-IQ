import React, { useState } from 'react'
import { hideProfile, showProfile } from '../../services/commentsApi'
import { DANGER_BUTTON, SUCCESS_BUTTON, commentError } from '../../utils/comments'
import { Button } from '../football/ui'
import { useConfirm } from '../useConfirm'

/**
 * For moderators: "Hide profile", which asks first, or "Show profile again" while it is `hidden`. `publicId` is the person's.
 * `onChanged(hidden, message)` runs after a change. If the server refuses, the reason shows here.
 */
const HideProfile = ({ name, publicId, hidden, onChanged }) => {
    const [busy, setBusy] = useState(false)
    const [failure, setFailure] = useState('')

    const ask = useConfirm(
        () =>
            !hidden && {
                title: `Hide ${name}’s profile?`,
                text: 'Others then see a neutral name and no photo on all their comments and on the leaderboard, until a moderator shows it again.',
                action: 'Hide profile',
                danger: true,
            },
    )

    const change = async () => {
        if (busy) return
        if (!hidden && !(await ask())) return
        setBusy(true)
        setFailure('')
        try {
            await (hidden ? showProfile : hideProfile)(publicId)
            onChanged(!hidden, hidden ? `${name}’s profile is visible again.` : `${name}’s profile is hidden.`)
        } catch (error) {
            setFailure(commentError(error))
        } finally {
            setBusy(false)
        }
    }

    return (
        <>
            {/* aria-disabled, not disabled: it keeps the focus while saving. */}
            <Button
                onClick={change}
                aria-disabled={busy || undefined}
                aria-label={hidden ? `Show ${name}’s profile again` : `Hide ${name}’s profile`}
                className={hidden ? SUCCESS_BUTTON : DANGER_BUTTON}
            >
                {busy ? (hidden ? 'Showing…' : 'Hiding…') : hidden ? 'Show profile again' : 'Hide profile'}
            </Button>
            {failure && (
                <p role="alert" className="basis-full text-[13px] text-fi-loss">
                    {failure}
                </p>
            )}
        </>
    )
}

export default HideProfile
