import React, { useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { ArrowRight, LogOut } from 'lucide-react'
import AuthLayout from '../components/auth/AuthLayout'
import { Alert, SubmitButton, TextField } from '../components/auth/Fields'
import { Pill, PlayerAvatar } from '../components/football/ui'
import { ClubStep, NationalStep, PlayersStep, Stepper } from '../components/onboarding/WizardSteps'
import { useAuth } from '../context/useAuth'
import { useApi } from '../hooks/useApi'
import { fetchWeeklyEmail, saveWeeklyEmail } from '../services/notificationsApi'
import { fetchTeams } from '../services/teamApi'
import { teamRef } from '../utils/onboarding'
import { PUBLIC_PROFILE } from '../utils/profile'
import { usePageTitle } from '../hooks/usePageTitle'

const STEPS = ['Your details', 'Club', 'National team', 'Players']
const COPY = [
    ['Complete your profile', 'Check your details, then choose the teams you want updates on.'],
    ['Choose your club', 'You’ll follow them automatically: fixtures, results and form.'],
    ['Choose your national team', 'For international fixtures, results and match predictions.'],
    ['Follow some players', 'Pick players from your club, or skip and follow them later.'],
]

/**
 * Profile completion for accounts without a club and national team: Google
 * sign-ups (no wizard) and accounts created before the wizard existed.
 */
const Welcome = () => {
    usePageTitle('Welcome')
    const navigate = useNavigate()
    const location = useLocation()
    const { user, supabase, refreshUser, signOut } = useAuth()
    const catalog = useApi('team-catalog', (signal) => fetchTeams({ signal }))
    const [step, setStep] = useState(0)
    const [name, setName] = useState(user?.fullName ?? user?.user_metadata?.name ?? '')
    const [club, setClub] = useState(null)
    const [nation, setNation] = useState(null)
    const [players, setPlayers] = useState([])
    const weekly = useApi('weekly-email', (signal) => fetchWeeklyEmail(signal)) // if it can't be loaded, the Dashboard asks
    const [emailMe, setEmailMe] = useState(false)
    const [touched, setTouched] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')

    const home = user?.isAdmin ? '/admin' : '/dashboard'
    if (user && !user.needsOnboarding) {
        const from = location.state?.from
        return <Navigate to={from?.pathname ? `${from.pathname}${from.search ?? ''}` : home} replace />
    }

    const isGoogle = user?.app_metadata?.provider === 'google'
    const nameError = name.trim().length < 2 ? 'Enter your name.' : ''

    const chooseClub = (team) => {
        if (team.id !== club?.id) setPlayers([])
        setClub(team)
    }

    const finish = async () => {
        setBusy(true)
        setError('')
        try {
            const { error: updateError } = await supabase.auth.updateUser({
                data: {
                    full_name: name.trim(),
                    favorites: {
                        club: teamRef(club),
                        national_team: teamRef(nation),
                        players: players.map((p) => ({ id: p.id, name: p.name, position_group: p.position_group, team_id: club.id })),
                    },
                    onboarding_completed: true,
                    onboarding_version: 2,
                },
            })
            if (updateError) throw updateError
            if (weekly.data?.ask) await saveWeeklyEmail(emailMe ? 'weekly' : 'off', 'welcome').catch(() => {}) // not saved: the Dashboard asks
            await refreshUser()
            const from = location.state?.from
            navigate(from?.pathname ? `${from.pathname}${from.search ?? ''}` : home, { replace: true })
        } catch (err) {
            setError(err?.message || 'Couldn’t save your profile. Please try again.')
        } finally {
            setBusy(false)
        }
    }

    const leave = async () => {
        await signOut()
        navigate('/login', { replace: true })
    }

    const [title, subtitle] = COPY[step]
    return (
        <AuthLayout
            wide={step > 0}
            title={title}
            subtitle={subtitle}
            footer={
                <button type="button" onClick={leave} className="inline-flex items-center gap-1.5 font-semibold text-fi-muted hover:text-fi-strong">
                    <LogOut className="size-4" aria-hidden="true" /> Not you? Sign out
                </button>
            }
        >
            <Stepper steps={STEPS} step={step} />

            {step === 0 && (
                <form
                    className="flex flex-col gap-5"
                    noValidate
                    onSubmit={(e) => {
                        e.preventDefault()
                        setTouched(true)
                        if (!nameError) setStep(1)
                    }}
                >
                    <div className="flex items-center gap-4 rounded-2xl border border-fi-border bg-fi-surface p-4">
                        <PlayerAvatar name={name || user?.email} photoUrl={user?.avatarUrl} size="md" />
                        <div className="min-w-0 flex-1">
                            <p className="truncate font-semibold text-fi-strong">{user?.email}</p>
                            {isGoogle ? <Pill className="mt-1">Signed in with Google</Pill> : <p className="text-xs text-fi-muted">Email account</p>}
                        </div>
                    </div>
                    <TextField
                        label="Full name"
                        autoComplete="name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        error={touched && nameError}
                        hint={isGoogle ? 'From your Google account; change it if you like.' : undefined}
                    />
                    <p className="text-xs leading-relaxed text-fi-muted">{PUBLIC_PROFILE}</p>
                    <SubmitButton>
                        Continue <ArrowRight className="size-4" aria-hidden="true" />
                    </SubmitButton>
                </form>
            )}
            {step === 1 && <ClubStep catalog={catalog} club={club} setClub={chooseClub} onBack={() => setStep(0)} onNext={() => setStep(2)} />}
            {step === 2 && <NationalStep catalog={catalog} nation={nation} setNation={setNation} onBack={() => setStep(1)} onNext={() => setStep(3)} />}
            {step === 3 && (
                <>
                    {error && <Alert>{error}</Alert>}
                    {weekly.data?.ask && (
                        <label className="mb-5 flex cursor-pointer items-start gap-3.5 rounded-2xl border border-fi-border bg-fi-surface p-5">
                            <input type="checkbox" checked={emailMe} onChange={(e) => setEmailMe(e.target.checked)} className="mt-0.5 size-6 shrink-0 accent-fi-accent" />
                            <span>
                                <span className="block font-semibold text-fi-strong">Email me my club’s week</span>
                                <span className="block text-sm text-fi-muted">Every Monday. Stop any time with one tap.</span>
                            </span>
                        </label>
                    )}
                    <PlayersStep
                        club={club}
                        players={players}
                        setPlayers={setPlayers}
                        onBack={() => setStep(2)}
                        onFinish={finish}
                        busy={busy}
                        finishLabel={players.length ? 'Finish' : 'Skip and finish'}
                    />
                </>
            )}
        </AuthLayout>
    )
}

export default Welcome
