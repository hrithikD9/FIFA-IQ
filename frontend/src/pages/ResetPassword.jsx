import React, { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { CheckCircle2, LoaderCircle, ShieldAlert } from 'lucide-react'
import AuthLayout from '../components/auth/AuthLayout'
import { Alert, PasswordField, PasswordRules, SubmitButton } from '../components/auth/Fields'
import { supabase } from '../services/supabaseClient'
import { isStrongPassword } from '../utils/password'

const getRecoveryHint = () => {
    const search = new URLSearchParams(window.location.search)
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
    return search.has('code') || search.get('type') === 'recovery' || hash.get('type') === 'recovery'
}

// Capture this before Supabase exchanges the callback code and cleans the URL.
const hasInitialRecoveryHint = getRecoveryHint()

const ResetPassword = () => {
    const navigate = useNavigate()
    const [password, setPassword] = useState('')
    const [confirm, setConfirm] = useState('')
    const [status, setStatus] = useState('checking') // checking | ready | invalid
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const [done, setDone] = useState(false)
    const valid = isStrongPassword(password) && password === confirm

    useEffect(() => {
        let mounted = true
        const {
            data: { subscription },
        } = supabase.auth.onAuthStateChange((event, session) => {
            if (!mounted) return
            if (event === 'PASSWORD_RECOVERY' || (session && hasInitialRecoveryHint)) {
                setStatus('ready')
                setError('')
            }
        })
        const verify = async () => {
            const { data, error: sessionError } = await supabase.auth.getSession()
            if (!mounted) return
            if (sessionError) {
                setError(sessionError.message)
                setStatus('invalid')
                return
            }
            if (data.session && hasInitialRecoveryHint) {
                setStatus('ready')
                return
            }
            window.setTimeout(() => mounted && setStatus((s) => (s === 'checking' ? 'invalid' : s)), 1200)
        }
        void verify()
        return () => {
            mounted = false
            subscription.unsubscribe()
        }
    }, [])

    const handleSubmit = async (event) => {
        event.preventDefault()
        if (busy || status !== 'ready') return
        if (!valid) {
            setError(isStrongPassword(password) ? 'Passwords don’t match.' : 'Choose a password that meets every requirement.')
            return
        }
        setError('')
        setBusy(true)
        try {
            const { error: updateError } = await supabase.auth.updateUser({ password })
            if (updateError) {
                setError(updateError.message)
                return
            }
            setDone(true)
            window.setTimeout(
                () => navigate('/login', { replace: true, state: { message: 'Password updated. Sign in with your new password.' } }),
                1400,
            )
        } catch (submitError) {
            setError(submitError instanceof Error ? submitError.message : 'Unable to update your password right now.')
        } finally {
            setBusy(false)
        }
    }

    if (status === 'checking') {
        return (
            <AuthLayout title="Reset your password">
                <p className="flex items-center gap-3 text-fi-muted" role="status">
                    <LoaderCircle className="size-5 animate-spin text-fi-accent" aria-hidden="true" /> Checking your reset link…
                </p>
            </AuthLayout>
        )
    }

    if (status === 'invalid') {
        return (
            <AuthLayout title="This link has expired">
                <div className="flex flex-col items-center gap-4 rounded-2xl border border-fi-border bg-fi-surface p-8 text-center">
                    <span className="grid size-14 place-items-center rounded-2xl bg-fi-momentum/10 text-fi-momentum">
                        <ShieldAlert className="size-7" aria-hidden="true" />
                    </span>
                    <p className="text-[15px] text-fi-text">
                        Reset links work once and expire after a while. Request a new one to continue.
                    </p>
                    {error && <p className="text-sm text-fi-loss">{error}</p>}
                    <Link
                        to="/forgot-password"
                        className="inline-flex min-h-11 items-center rounded-xl bg-fi-accent px-5 font-semibold text-fi-on-accent hover:bg-fi-accent-hover"
                    >
                        Send a new link
                    </Link>
                </div>
            </AuthLayout>
        )
    }

    return (
        <AuthLayout title="Choose a new password" subtitle="Use something you haven’t used on FIFA-IQ before.">
            {done ? (
                <Alert tone="success">Password updated. Taking you to sign in…</Alert>
            ) : (
                <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
                    {error && <Alert>{error}</Alert>}
                    <PasswordField label="New password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                    <PasswordRules password={password} />
                    <PasswordField
                        label="Confirm new password"
                        autoComplete="new-password"
                        value={confirm}
                        onChange={(e) => setConfirm(e.target.value)}
                        error={confirm && password !== confirm ? 'Passwords don’t match.' : ''}
                    />
                    <SubmitButton busy={busy} busyLabel="Updating…" disabled={!valid}>
                        <CheckCircle2 className="size-5" aria-hidden="true" /> Update password
                    </SubmitButton>
                </form>
            )}
        </AuthLayout>
    )
}

export default ResetPassword
