import React, { useState } from 'react'
import { commentError } from '../../utils/comments'
import { Button } from '../football/ui'

/** A button that waits for `onAction`. With `ask` that comes first, and nothing happens unless it gives true. If that fails, the reason shows on its own line: the parent is a wrapping flex row. */
const ActionButton = ({ ask, onAction, busyText, disabled, children, ...rest }) => {
    const [busy, setBusy] = useState(false)
    const [failure, setFailure] = useState('')

    const run = async () => {
        if (ask && !(await ask())) return
        setBusy(true)
        setFailure('')
        try {
            await onAction()
        } catch (error) {
            setFailure(commentError(error))
        } finally {
            setBusy(false)
        }
    }

    return (
        <>
            <Button {...rest} onClick={run} disabled={busy || disabled}>
                {busy ? busyText : children}
            </Button>
            {failure && (
                <p role="alert" className="order-last basis-full text-[13px] text-fi-loss">
                    {failure}
                </p>
            )}
        </>
    )
}

export default ActionButton
