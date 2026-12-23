import React, { useState } from 'react'
import { MailCheck } from 'lucide-react'
import { useAuth } from '../../context/useAuth'
import { lastNow, useNow } from '../../hooks/useNow'
import { authErrorKind, resendErrorMessage } from '../../utils/authErrors'
import { isValidEmail } from '../../utils/password'
import { markResent, resendWait } from '../../utils/resendCooldown'

/**
 * "Resend confirmation email" with a 60-second cooldown per address, shown on the button.
 * Place it outside alert and status boxes, or screen readers read the countdown every second.
 * Sends a new sign-up link to `email`; the result is a fixed, friendly sentence (never Supabase's text).
 * The success line doesn't say whether the address has an account, so it can't be used to
 * find out who is registered.
 */
const ResendConfirmation = ({ email, label = 'Resend confirmation email', missingEmail = 'Enter your email address first.' }) => {
    const { resendConfirmation } = useAuth()
    const [busy, setBusy] = useState(false)
    const [result, setResult] = useState('')

    const address = email.trim().toLowerCase()
    const now = useNow(resendWait(address, lastNow()) > 0) // every second only while waiting
    const wait = Math.ceil(resendWait(address, now) / 1000)

    const send = async () => {
        if (!isValidEmail(address)) {
            setResult(missingEmail)
            return
        }
        setBusy(true)
        setResult('')
        try {
            const { error } = await resendConfirmation(address)
            if (error) {
                setResult(resendErrorMessage(error))
                if (authErrorKind(error) === 'rate_limit') markResent(address)
            } else {
                setResult(`If ${address} has an account waiting for confirmation, a new link is on its way. Check your inbox and spam folder.`)
                markResent(address)
            }
        } catch (err) {
            setResult(resendErrorMessage(err))
        } finally {
            setBusy(false)
        }
    }

    return (
        <div className="mt-3 flex flex-col items-start gap-2">
            <button
                type="button"
                onClick={send}
                disabled={busy || wait > 0}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-current/40 px-4 text-sm font-semibold transition-colors hover:bg-current/10 disabled:opacity-60"
            >
                <MailCheck className="size-4" aria-hidden="true" />
                {busy ? 'Sending…' : wait > 0 ? `Resend in ${wait}s` : label}
            </button>
            <p aria-live="polite" className="text-sm">
                {result}
            </p>
        </div>
    )
}

export default ResendConfirmation
