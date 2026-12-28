import React, { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import AuthLayout from '../components/auth/AuthLayout'
import { Alert, PasswordField, SubmitButton, TextField } from '../components/auth/Fields'
import ResendConfirmation from '../components/auth/ResendConfirmation'
import { AgreeLine, EmailButton, GoogleButton, OptionDivider } from '../components/auth/SignInOptions'
import { useAuth } from '../context/useAuth'
import { authErrorKind, googleErrorMessage, googleReturnMessage, linkErrorFrom, signInErrorMessage } from '../utils/authErrors'
import { readLastUsed } from '../utils/lastUsed'
import { isValidEmail } from '../utils/password'
import { isAdmin } from '../utils/roles'
import { usePageTitle } from '../hooks/usePageTitle'

/** Where to go after signing in: the page that sent the user here, else their home. */
const destination = (location, user) => {
    const from = location.state?.from
    if (from?.pathname && !['/login', '/signup'].includes(from.pathname)) return `${from.pathname}${from.search ?? ''}`
    return isAdmin(user?.app_metadata) ? '/admin' : '/dashboard'
}

/** Supabase sends otp_expired for a link that is too old or was already used. */
const linkErrorText = (code) =>
    code === 'otp_expired'
        ? 'This confirmation link has expired or has already been used.'
        : 'This confirmation link isn’t valid any more.'

const Login = () => {
    usePageTitle('Sign in')
    const navigate = useNavigate()
    const location = useLocation()
    const { signIn, signInWithGoogle } = useAuth()
    const notice = location.state?.message ?? ''
    const [email, setEmail] = useState(location.state?.email ?? '')
    const [password, setPassword] = useState('')
    const [busy, setBusy] = useState(false)
    const [googleBusy, setGoogleBusy] = useState(false)
    const [googleError, setGoogleError] = useState(() => (location.state?.googleError ? googleReturnMessage(location.state.googleError) : ''))
    const [error, setError] = useState('')
    const [unconfirmed, setUnconfirmed] = useState(false)
    const [linkError] = useState(() => linkErrorFrom(location))
    const [lastUsed] = useState(readLastUsed)
    // Open from the start when there is something to say or to continue.
    const [formOpen, setFormOpen] = useState(Boolean(notice || email || linkError))
    const [focusEmail, setFocusEmail] = useState(false)

    const handleSubmit = async (event) => {
        event.preventDefault()
        if (busy) return
        setGoogleError('')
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
        setGoogleError('')
        setError('')
        try {
            await signInWithGoogle() // redirects away on success
        } catch (googleFailure) {
            setGoogleError(googleErrorMessage(googleFailure))
            setGoogleBusy(false)
        }
    }

    return (
        <AuthLayout
            title="Sign in to FIFA-IQ"
            footer={
                <>
                    New to FIFA-IQ?{' '}
                    <Link to="/signup" className="font-semibold text-fi-link hover:text-fi-accent-light">
                        Create a free account
                    </Link>
                    <AgreeLine />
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

            {googleError && <Alert>{googleError}</Alert>}
            <div className="flex flex-col gap-4">
                <GoogleButton onClick={handleGoogle} busy={googleBusy} lastUsed={lastUsed === 'google'} />
                {!formOpen && (
                    <EmailButton
                        onClick={() => {
                            setFocusEmail(true)
                            setFormOpen(true)
                        }}
                        lastUsed={lastUsed === 'email'}
                    />
                )}
            </div>

            {formOpen && (
                <>
                    <OptionDivider />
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
                            autoFocus={focusEmail}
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
                </>
            )}
        </AuthLayout>
    )
}

export default Login
