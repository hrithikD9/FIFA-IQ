import React, { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import AuthLayout from '../components/auth/AuthLayout'
import { Alert, GoogleIcon, PasswordField, SubmitButton, TextField } from '../components/auth/Fields'
import ResendConfirmation from '../components/auth/ResendConfirmation'
import { useAuth } from '../context/useAuth'
import { authErrorKind, googleErrorMessage, googleReturnMessage, linkErrorFrom, signInErrorMessage } from '../utils/authErrors'
import { isValidEmail } from '../utils/password'

/** Where to go after signing in: the page that sent the user here, else their home. */
const destination = (location, user) => {
    const from = location.state?.from
    if (from?.pathname && !['/login', '/signup'].includes(from.pathname)) return `${from.pathname}${from.search ?? ''}`
    const meta = user?.app_metadata ?? {}
    return meta.is_admin || meta.role === 'admin' ? '/admin' : '/dashboard'
}

/** Supabase sends otp_expired for a link that is too old or was already used. */
const linkErrorText = (code) =>
    code === 'otp_expired'
        ? 'This confirmation link has expired or has already been used.'
        : 'This confirmation link isn’t valid any more.'

const Login = () => {
    const navigate = useNavigate()
    const location = useLocation()
    const { signIn, signInWithGoogle } = useAuth()
    const notice = location.state?.message ?? ''
    const [email, setEmail] = useState(location.state?.email ?? '')
    const [password, setPassword] = useState('')
    const [busy, setBusy] = useState(false)
    const [googleBusy, setGoogleBusy] = useState(false)
    const [error, setError] = useState(() => (location.state?.googleError ? googleReturnMessage(location.state.googleError) : ''))
    const [unconfirmed, setUnconfirmed] = useState(false)
    const [linkError] = useState(() => linkErrorFrom(location))

    const handleSubmit = async (event) => {
        event.preventDefault()
        if (busy) return
        if (!isValidEmail(email) || !password) {
            setError('Enter your email address and password.')
            return
        }
        setBusy(true)
        setError('')
        setUnconfirmed(false)
        try {
            const normalizedEmail = email.trim().toLowerCase()
            const { data, error: signInError } = await signIn({ email: normalizedEmail, password })
            if (signInError) {
                if (authErrorKind(signInError) === 'unconfirmed') {
                    setUnconfirmed(true)
                    return
                }
                setError(signInErrorMessage(signInError))
                return
            }

            navigate(destination(location, data?.user), { replace: true })
        } catch (submitError) {
            setError(signInErrorMessage(submitError))
        } finally {
            setBusy(false)
        }
    }

    const handleGoogle = async () => {
        setGoogleBusy(true)
        setError('')
        try {
            await signInWithGoogle() // redirects away on success
        } catch (googleError) {
            setError(googleErrorMessage(googleError))
            setGoogleBusy(false)
        }
    }

    return (
        <AuthLayout
            title="Welcome back"
            subtitle="Sign in to see your predictions, fixtures and the teams you follow."
            footer={
                <>
                    New to FIFA-IQ?{' '}
                    <Link to="/signup" className="font-semibold text-fi-link hover:text-fi-accent-light">
                        Create a free account
                    </Link>
                </>
            }
        >
            {notice && <Alert tone="success">{notice}</Alert>}
            {linkError && !unconfirmed && (
                <div>
                    <Alert>
                        <strong className="block">{linkErrorText(linkError.code)}</strong>
                        Enter your email below and we’ll send you a new confirmation link. If you already confirmed, just sign in.
                    </Alert>
                    <ResendConfirmation email={email} label="Send a new confirmation link" />
                </div>
            )}

            <button
                type="button"
                onClick={handleGoogle}
                disabled={googleBusy}
                className="inline-flex min-h-12 w-full items-center justify-center gap-3 rounded-xl border border-fi-border bg-fi-surface font-semibold text-fi-strong transition-colors hover:border-fi-accent/50 disabled:opacity-60"
            >
                <GoogleIcon />
                {googleBusy ? 'Opening Google…' : 'Continue with Google'}
            </button>

            <div className="flex items-center gap-4 text-xs text-fi-muted" aria-hidden="true">
                <span className="h-px flex-1 bg-fi-border" />
                or with email
                <span className="h-px flex-1 bg-fi-border" />
            </div>

            <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
                {error && <Alert>{error}</Alert>}
                {unconfirmed && (
                    <div>
                        <Alert tone="info">
                            <strong className="block">Please confirm your email</strong>
                            We sent a confirmation link to {email.trim().toLowerCase()}. Open it to finish creating your account, then sign in.
                        </Alert>
                        <ResendConfirmation email={email} />
                    </div>
                )}
                <TextField
                    label="Email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                />
                <PasswordField
                    label="Password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    labelRight={
                        <Link to="/forgot-password" className="text-sm font-semibold text-fi-link hover:text-fi-accent-light">
                            Forgot password?
                        </Link>
                    }
                />
                <SubmitButton busy={busy} busyLabel="Signing in…">
                    Sign in
                </SubmitButton>
            </form>
        </AuthLayout>
    )
}

export default Login
