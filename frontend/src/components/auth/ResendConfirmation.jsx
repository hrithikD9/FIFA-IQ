import React, { useEffect, useState } from 'react'
import { MailCheck } from 'lucide-react'
import { useAuth } from '../../context/useAuth'
import { authErrorKind, resendErrorMessage } from '../../utils/authErrors'
import { isValidEmail } from '../../utils/password'

const RESEND_COOLDOWN_SECONDS = 60

/**
 * "Resend confirmation email" with a 60-second cooldown shown on the button. Sends a new
 * sign-up link to `email`; the result is a fixed, friendly sentence (never Supabase's text).
 * The success line doesn't say whether the address has an account, so it can't be used to
 * find out who is registered.
 */
const ResendConfirmation = ({ email, label = 'Resend confirmation email', missingEmail = 'Enter your email address first.' }) => {
    const { resendConfirmation } = useAuth()
    const [busy, setBusy] = useState(false)
    const [wait, setWait] = useState(0)
    const [result, setResult] = useState('')

    useEffect(() => {
        if (wait <= 0) return undefined
        const timer = setTimeout(() => setWait((s) => s - 1), 1000)
        return () => clearTimeout(timer)
    }, [wait])

    const send = async () => {
        const address = email.trim().toLowerCase()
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
                if (authErrorKind(error) === 'rate_limit') setWait(RESEND_COOLDOWN_SECONDS)
            } else {
                setResult(`If ${address} has an account waiting for confirmation, a new link is on its way. Check your inbox and spam folder.`)
                setWait(RESEND_COOLDOWN_SECONDS)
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
