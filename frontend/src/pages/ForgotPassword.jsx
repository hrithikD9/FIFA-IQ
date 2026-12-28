import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, MailCheck } from 'lucide-react'
import AuthLayout from '../components/auth/AuthLayout'
import { Alert, SubmitButton, TextField } from '../components/auth/Fields'
import { supabase } from '../services/supabaseClient'
import { resetRequestErrorMessage } from '../utils/authErrors'
import { isValidEmail } from '../utils/password'
import { usePageTitle } from '../hooks/usePageTitle'

const ForgotPassword = () => {
    usePageTitle('Reset your password')
    const [email, setEmail] = useState('')
    const [error, setError] = useState('')
    const [sentTo, setSentTo] = useState('')
    const [busy, setBusy] = useState(false)

    const handleSubmit = async (event) => {
        event.preventDefault()
        if (busy) return
        if (!isValidEmail(email)) {
            setError('Enter a valid email address.')
            return
        }
        setError('')
        setBusy(true)
        try {
            const address = email.trim().toLowerCase()
            const { error: resetError } = await supabase.auth.resetPasswordForEmail(address, {
                redirectTo: `${window.location.origin}/reset-password`,
            })
            if (resetError) {
                setError(resetRequestErrorMessage(resetError))
                return
            }
            setSentTo(address)
        } catch (submitError) {
            setError(resetRequestErrorMessage(submitError))
        } finally {
            setBusy(false)
        }
    }

    const back = (
        <Link to="/login" className="inline-flex items-center gap-1.5 font-semibold text-fi-link hover:text-fi-accent-light">
            <ArrowLeft className="size-4" aria-hidden="true" /> Back to sign in
        </Link>
    )

    if (sentTo) {
        return (
            <AuthLayout title="Check your inbox" footer={back}>
                <div className="flex flex-col items-center gap-4 rounded-2xl border border-fi-border bg-fi-surface p-8 text-center">
                    <span className="grid size-14 place-items-center rounded-2xl bg-fi-win/10 text-fi-win">
                        <MailCheck className="size-7" aria-hidden="true" />
                    </span>
                    <p className="text-[15px] text-fi-text">
                        If an account exists for <span className="font-semibold text-fi-strong">{sentTo}</span>, a reset link is on its
                        way. It may take a minute; check your spam folder too.
                    </p>
                    <button
                        type="button"
                        onClick={() => setSentTo('')}
                        className="text-sm font-semibold text-fi-link hover:text-fi-accent-light"
                    >
                        Use a different email
                    </button>
                </div>
            </AuthLayout>
        )
    }

    return (
        <AuthLayout title="Reset your password" subtitle="Enter your account email and we’ll send you a secure reset link." footer={back}>
            <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
                {error && <Alert>{error}</Alert>}
                <TextField
                    label="Email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                />
                <SubmitButton busy={busy} busyLabel="Sending…">
                    Send reset link
                </SubmitButton>
            </form>
        </AuthLayout>
    )
}

export default ForgotPassword
