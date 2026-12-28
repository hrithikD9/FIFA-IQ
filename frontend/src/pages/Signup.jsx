import React, { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight, MailCheck } from 'lucide-react'
import AuthLayout from '../components/auth/AuthLayout'
import { Alert, PasswordField, PasswordRules, SubmitButton, TextField } from '../components/auth/Fields'
import { AgreeLine, EmailButton, GoogleButton, OptionDivider } from '../components/auth/SignInOptions'
import {
    ClubStep,
    NationalStep,
    PlayersStep,
    Stepper,
} from '../components/onboarding/WizardSteps'
import { useAuth } from '../context/useAuth'
import { teamRef } from '../utils/onboarding'
import { ACCOUNT_STEP_KINDS, authErrorKind, googleErrorMessage, signUpErrorMessage } from '../utils/authErrors'
import { useApi } from '../hooks/useApi'
import { fetchTeams } from '../services/teamApi'
import { isStrongPassword, isValidEmail } from '../utils/password'
import { PUBLIC_PROFILE } from '../utils/profile'
import { usePageTitle } from '../hooks/usePageTitle'

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------
const AccountStep = ({ account, setAccount, onNext, error, formOpen, openForm }) => {
    const { signInWithGoogle } = useAuth()
    const [touched, setTouched] = useState(false)
    const [googleError, setGoogleError] = useState('')
    const [focusName, setFocusName] = useState(false)
    const problems = {
        fullName: account.fullName.trim().length < 2 ? 'Enter your name.' : '',
        email: !isValidEmail(account.email) ? 'Enter a valid email address.' : '',
        password: !isStrongPassword(account.password) ? 'Choose a password that meets every requirement.' : '',
        confirm: account.confirm !== account.password ? 'Passwords don’t match.' : '',
    }
    const valid = Object.values(problems).every((p) => !p)
    const set = (key) => (e) => setAccount({ ...account, [key]: e.target.value })

    return (
        <>
            {error && <Alert>{error}</Alert>}
            {googleError && <Alert>{googleError}</Alert>}
            <div className="flex flex-col gap-4">
                <GoogleButton onClick={() => signInWithGoogle().catch((err) => setGoogleError(googleErrorMessage(err)))} />
                {!formOpen && (
                    <EmailButton
                        onClick={() => {
                            setFocusName(true)
                            openForm()
                        }}
                    />
                )}
            </div>
            {formOpen && (
                <>
                    <OptionDivider />
                    <form
                        className="flex flex-col gap-5"
                        noValidate
                        onSubmit={(e) => {
                            e.preventDefault()
                            setTouched(true)
                            if (valid) onNext()
                        }}
                    >
                        <TextField label="Full name" autoComplete="name" autoFocus={focusName} value={account.fullName} onChange={set('fullName')} error={touched && problems.fullName} />
                        <TextField label="Email" type="email" autoComplete="email" placeholder="you@example.com" value={account.email} onChange={set('email')} error={touched && problems.email} />
                        <PasswordField label="Password" autoComplete="new-password" value={account.password} onChange={set('password')} />
                        <PasswordRules password={account.password} />
                        <PasswordField label="Confirm password" autoComplete="new-password" value={account.confirm} onChange={set('confirm')} error={account.confirm && problems.confirm} />
                        <p className="text-xs leading-relaxed text-fi-muted">{PUBLIC_PROFILE}</p>
                        <SubmitButton>
                            Continue <ArrowRight className="size-4" aria-hidden="true" />
                        </SubmitButton>
                    </form>
                </>
            )}
        </>
    )
}

// ---------------------------------------------------------------------------
// Wizard
// ---------------------------------------------------------------------------
const STEP_COPY = [
    ['Create your account', 'Free. Next, choose the teams and players you want updates on.'],
    ['Choose your club', 'You’ll follow them automatically: fixtures, results and form.'],
    ['Choose your national team', 'For international fixtures, results and match predictions.'],
    ['Follow some players', 'Pick players from your club, or skip and follow them later.'],
]

const Signup = () => {
    usePageTitle('Sign up')
    const navigate = useNavigate()
    const { signUp } = useAuth()
    const catalog = useApi('team-catalog', (signal) => fetchTeams({ signal }))
    const [step, setStep] = useState(0)
    const [formOpen, setFormOpen] = useState(false) // here, so that it stays open after coming back from a later step
    const [account, setAccount] = useState({ fullName: '', email: '', password: '', confirm: '' })
    const [club, setClub] = useState(null)
    const [nation, setNation] = useState(null)
    const [players, setPlayers] = useState([])
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [accountError, setAccountError] = useState('')
    const [confirmEmail, setConfirmEmail] = useState('')

    const chooseClub = (team) => {
        if (team.id !== club?.id) setPlayers([]) // players belong to the chosen club
        setClub(team)
    }

    const finish = async () => {
        setBusy(true)
        setError('')
        const email = account.email.trim().toLowerCase()
        try {
            const { data, error: signUpError } = await signUp({
                email,
                password: account.password,
                fullName: account.fullName.trim(),
                metadata: {
                    favorites: {
                        club: teamRef(club),
                        national_team: teamRef(nation),
                        players: players.map((p) => ({ id: p.id, name: p.name, position_group: p.position_group, team_id: club.id })),
                    },
                    onboarding_completed: true,
                    onboarding_version: 2,
                },
            })
            // A registered email gets the same screen as a new one, so sign-up doesn't say who has
            // an account. With email confirmation on, Supabase returns it as a user with no
            // identities, which falls through to that screen; else as an error.
            if (signUpError && authErrorKind(signUpError) !== 'exists') {
                // Email or password problems go back to the account step; anything else (the
                // confirmation email couldn't be sent, rate limits, network) keeps the user on
                // this step with every choice in place, so they can simply try again.
                if (ACCOUNT_STEP_KINDS.has(authErrorKind(signUpError))) {
                    setAccountError(signUpErrorMessage(signUpError))
                    setStep(0)
                } else {
                    setError(signUpErrorMessage(signUpError))
                }
                return
            }
            if (data?.session) {
                navigate('/dashboard', { replace: true })
                return
            }
            setConfirmEmail(email)
        } catch (err) {
            setError(signUpErrorMessage(err))
        } finally {
            setBusy(false)
        }
    }

    if (confirmEmail) {
        return (
            <AuthLayout title="Confirm your email">
                <div className="flex flex-col items-center gap-4 rounded-2xl border border-fi-border bg-fi-surface p-8 text-center">
                    <span className="grid size-14 place-items-center rounded-2xl bg-fi-win/10 text-fi-win">
                        <MailCheck className="size-7" aria-hidden="true" />
                    </span>
                    <p className="text-[15px] text-fi-text">
                        We sent a confirmation link to <span className="font-semibold text-fi-strong">{confirmEmail}</span>. Open it, then
                        sign in. Your favourites are saved with your account and will be ready.
                    </p>
                    <Link to="/login" state={{ email: confirmEmail }} className="font-semibold text-fi-link hover:text-fi-accent-light">
                        Go to sign in →
                    </Link>
                    <p className="text-sm text-fi-muted">
                        Already have an account?{' '}
                        <Link to="/login" state={{ email: confirmEmail }} className="font-semibold text-fi-link hover:text-fi-accent-light">
                            Sign in
                        </Link>{' '}
                        or{' '}
                        <Link to="/forgot-password" className="font-semibold text-fi-link hover:text-fi-accent-light">
                            reset your password
                        </Link>
                        .
                    </p>
                </div>
            </AuthLayout>
        )
    }

    const [title, subtitle] = STEP_COPY[step]
    return (
        <AuthLayout
            wide={step > 0}
            title={title}
            subtitle={subtitle}
            footer={
                step === 0 && (
                    <>
                        Already have an account?{' '}
                        <Link to="/login" className="font-semibold text-fi-link hover:text-fi-accent-light">
                            Sign in
                        </Link>
                        <AgreeLine newTab />
                    </>
                )
            }
        >
            <Stepper steps={['Account', 'Club', 'National team', 'Players']} step={step} />
            {step === 0 && (
                <AccountStep
                    account={account}
                    setAccount={(a) => {
                        setAccount(a)
                        setAccountError('')
                    }}
                    error={accountError}
                    formOpen={formOpen}
                    openForm={() => setFormOpen(true)}
                    onNext={() => setStep(1)}
                />
            )}
            {step === 1 && <ClubStep catalog={catalog} club={club} setClub={chooseClub} onBack={() => setStep(0)} onNext={() => setStep(2)} />}
            {step === 2 && <NationalStep catalog={catalog} nation={nation} setNation={setNation} onBack={() => setStep(1)} onNext={() => setStep(3)} />}
            {step === 3 && (
                <PlayersStep
                    club={club}
                    players={players}
                    setPlayers={setPlayers}
                    onBack={() => setStep(2)}
                    onFinish={finish}
                    busy={busy}
                    error={error}
                    finishLabel={players.length ? 'Create account' : 'Skip and create account'}
                    busyLabel="Creating account…"
                />
            )}
        </AuthLayout>
    )
}

export default Signup
