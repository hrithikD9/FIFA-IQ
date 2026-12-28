import React, { useCallback, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Compass, Heart, KeyRound, LogOut, MonitorSmartphone, Pencil } from 'lucide-react'
import { Alert, PasswordField, PasswordRules } from '../components/auth/Fields'
import FollowingCard from '../components/follows/FollowingCard'
import { Button, Card, CrestBadge, Pill, PlayerAvatar, Segmented } from '../components/football/ui'
import NotificationSettings from '../components/notifications/NotificationSettings'
import { DangerZone, LeagueSettings, ProfileDetails } from '../components/profile/ProfileSections'
import PageTour from '../components/tour/PageTour'
import SectionTitle from '../components/profile/SectionTitle'
import AppearanceSettings from '../components/profile/AppearanceSettings'
import { ClubStep, NationalStep } from '../components/onboarding/WizardSteps'
import { useConfirm } from '../components/useConfirm'
import { useToast } from '../components/useToast'
import { useAuth } from '../context/useAuth'
import { useFollows } from '../context/useFollows'
import { useApi } from '../hooks/useApi'
import { useRole } from '../hooks/useRole'
import { useUnsavedChanges } from '../hooks/useUnsavedChanges'
import { updateMyClub } from '../services/commentsApi'
import { fetchProfile } from '../services/profileApi'
import { fetchTeams } from '../services/teamApi'
import { teamRef } from '../utils/onboarding'
import { isStrongPassword } from '../utils/password'
import { replayTours } from '../utils/tour'
import { usePageTitle } from '../hooks/usePageTitle'

const TABS = [
    { value: 'profile', label: 'Profile' },
    { value: 'football', label: 'Football', tour: 'profile-football' },
    { value: 'league', label: 'League', tour: 'profile-league' },
    { value: 'notifications', label: 'Notifications' },
    { value: 'security', label: 'Security' },
    { value: 'danger', label: 'Danger zone' },
]
// Older links (?tab=favourites, ?tab=following) open the Football section.
const TAB_ALIASES = { favourites: 'football', following: 'football' }

const memberSince = (iso) =>
    iso ? new Date(iso).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) : null

// -- Favourites -------------------------------------------------------------------

const FavouriteCard = ({ label, team, subtitle, onChange, tone }) => (
    <div className="flex items-center gap-4 rounded-2xl border border-fi-border bg-fi-inset p-4">
        {team ? (
            <CrestBadge team={{ name: team.name, crest: team.crest, tla: team.tla }} size="lg" className="rounded-2xl" />
        ) : (
            <span className="grid size-16 place-items-center rounded-2xl border-2 border-dashed border-fi-border text-2xl text-fi-muted">?</span>
        )}
        <div className="min-w-0 flex-1">
            <Pill tone={tone}>{label}</Pill>
            <p className="mt-1 truncate font-display text-xl font-semibold text-fi-strong">{team?.name ?? 'Not chosen yet'}</p>
            {subtitle && <p className="truncate text-sm text-fi-muted">{subtitle}</p>}
        </div>
        <Button onClick={onChange} className="shrink-0">
            <Pencil className="size-4" aria-hidden="true" /> Change
        </Button>
    </div>
)

const Favourites = ({ user, supabase, refreshUser, toast }) => {
    const { ensure } = useFollows()
    const [editing, setEditing] = useState(null) // 'club' | 'nation' | null
    const [draft, setDraft] = useState(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const catalog = useApi(editing ? 'team-catalog' : null, (signal) => fetchTeams({ signal }))

    const start = (kind) => {
        setEditing(kind)
        setDraft(kind === 'club' ? user?.favoriteClub : user?.favoriteNation)
        setError('')
    }

    const save = async () => {
        if (!draft) return
        const isClub = editing === 'club'
        setBusy(true)
        setError('')
        try {
            // Catalogue teams need converting; the current favourite is already saved in that shape.
            const ref = draft.logo_url || draft.flag_url ? teamRef(draft) : draft
            const favorites = { ...(user?.favorites ?? {}), [isClub ? 'club' : 'national_team']: ref }
            const { error: updateError } = await supabase.auth.updateUser({ data: { favorites } })
            if (updateError) throw updateError
            // The club is saved, whatever happens here; the next change of club, name or photo does it too.
            if (isClub) updateMyClub().catch(() => {})
            await refreshUser()
            try {
                await ensure({
                    entity_type: isClub ? 'club' : 'national_team',
                    entity_id: ref.id,
                    name: ref.name,
                    crest: ref.crest ?? null,
                    meta: isClub ? { league: ref.league ?? null } : {},
                })
            } catch {
                // Saved as favourite; following can be retried from the team page.
            }
            toast.success(isClub ? 'Club updated' : 'National team updated', `${ref.name} is now your ${isClub ? 'club' : 'national team'}.`)
            setEditing(null)
        } catch (err) {
            setError(err?.message || 'Couldn’t save. Please try again.')
        } finally {
            setBusy(false)
        }
    }

    const club = user?.favoriteClub
    const nation = user?.favoriteNation
    return (
        <Card className="flex flex-col gap-5 p-5 sm:p-6">
            <SectionTitle
                icon={Heart}
                title="Your favourites"
                subtitle="Your club sets the fixtures and results on your dashboard; your national team is pre-filled for predictions."
            />
            {error && <Alert>{error}</Alert>}
            {editing === 'club' ? (
                <ClubStep
                    catalog={catalog}
                    club={draft}
                    setClub={setDraft}
                    onBack={() => setEditing(null)}
                    backLabel="Cancel"
                    onNext={save}
                    busy={busy}
                    nextLabel={busy ? 'Saving…' : 'Save club'}
                />
            ) : editing === 'nation' ? (
                <NationalStep
                    catalog={catalog}
                    nation={draft}
                    setNation={setDraft}
                    onBack={() => setEditing(null)}
                    backLabel="Cancel"
                    onNext={save}
                    busy={busy}
                    nextLabel={busy ? 'Saving…' : 'Save national team'}
                />
            ) : (
                <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                    <FavouriteCard label="Your club" tone="accent" team={club} subtitle={club?.league} onChange={() => start('club')} />
                    <FavouriteCard label="National team" tone="opp" team={nation} subtitle="International fixtures & predictions" onChange={() => start('nation')} />
                </div>
            )}
            {!editing && (
                <p className="text-xs text-fi-muted">
                    Your club’s logo shows next to your name on your match comments. A new favourite is followed automatically. Your old
                    one stays in{' '}
                    <Link to="/profile?tab=football" className="font-semibold text-fi-link hover:text-fi-accent-light">
                        Following
                    </Link>{' '}
                    until you unfollow it.
                </p>
            )}
        </Card>
    )
}

// -- Security -------------------------------------------------------------------

const Security = ({ user, supabase, signOut, toast, navigate }) => {
    const isGoogle = user?.provider === 'google'
    const [password, setPassword] = useState('')
    const [confirm, setConfirm] = useState('')
    const [saving, setSaving] = useState(false)
    const [touched, setTouched] = useState(false)
    const mismatch = confirm.length > 0 && password !== confirm
    const valid = isStrongPassword(password) && password === confirm

    const save = async (e) => {
        e.preventDefault()
        setTouched(true)
        if (saving || !valid) return
        setSaving(true)
        try {
            const { error } = await supabase.auth.updateUser({ password })
            if (error) throw error
            setPassword('')
            setConfirm('')
            setTouched(false)
            toast.success(isGoogle ? 'Password set' : 'Password updated', 'Use it next time you sign in with your email.')
        } catch (err) {
            toast.error('Update failed', err?.message || 'Unable to update your password right now.')
        } finally {
            setSaving(false)
        }
    }

    const signOutEverywhere = async () => {
        try {
            await signOut({ scope: 'global' })
            navigate('/login', { replace: true })
        } catch (err) {
            toast.error('Sign-out failed', err?.message || 'Please try again.')
        }
    }

    return (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
            <Card className="flex flex-col gap-5 p-5 sm:p-6">
                <SectionTitle
                    icon={KeyRound}
                    title={isGoogle ? 'Set a password' : 'Change password'}
                    subtitle={isGoogle ? 'You sign in with Google. Add a password to also sign in with your email.' : `For ${user?.email ?? 'your account'}`}
                />
                <form onSubmit={save} noValidate className="flex max-w-xl flex-col gap-4">
                    <PasswordField label="New password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                    <PasswordRules password={password} />
                    <PasswordField
                        label="Confirm new password"
                        autoComplete="new-password"
                        value={confirm}
                        error={(mismatch || (touched && !confirm)) && 'Passwords don’t match.'}
                        onChange={(e) => setConfirm(e.target.value)}
                    />
                    <Button type="submit" variant="primary" disabled={!valid || saving} className="self-start">
                        {saving ? 'Saving…' : isGoogle ? 'Set password' : 'Update password'}
                    </Button>
                </form>
            </Card>
            <Card className="flex flex-col gap-4 p-5 sm:p-6">
                <SectionTitle icon={MonitorSmartphone} title="Sessions" />
                <p className="text-sm leading-relaxed text-fi-muted">
                    Lost a device or used a shared computer? Sign out everywhere, including this browser.
                </p>
                <Button onClick={signOutEverywhere} className="self-start">
                    <LogOut className="size-4" aria-hidden="true" /> Sign out of all devices
                </Button>
            </Card>
        </div>
    )
}

// -- Page -------------------------------------------------------------------

const PersonalSettings = () => {
    usePageTitle('Your profile')
    const { user, supabase, refreshUser, signOut } = useAuth()
    const toast = useToast()
    const navigate = useNavigate()
    const [params, setParams] = useSearchParams()
    const asked = TAB_ALIASES[params.get('tab')] ?? params.get('tab')
    const tab = TABS.some((t) => t.value === asked) ? asked : 'profile'
    const shared = { user, supabase, refreshUser, toast }
    const profile = useApi('profile', (signal) => fetchProfile(signal))
    const moderator = useRole().data?.role === 'moderator'
    const [dirty, setDirty] = useState({})
    const markDirty = useCallback((section, value) => setDirty((d) => (d[section] === value ? d : { ...d, [section]: value })), [])
    const onProfileDirty = useCallback((value) => markDirty('profile', value), [markDirty])
    const onLeagueDirty = useCallback((value) => markDirty('league', value), [markDirty])
    useUnsavedChanges(Object.values(dirty).some(Boolean))

    const ask = useConfirm(() => dirty[tab] && { title: 'Leave without saving?', text: 'You have unsaved changes.', action: 'Leave without saving', danger: true })

    const switchTab = async (value) => {
        if (value === tab) return
        if (dirty[tab] && !(await ask())) return
        setDirty((d) => ({ ...d, [tab]: false }))
        setParams(value === 'profile' ? {} : { tab: value }, { replace: true })
    }

    const displayName = user?.fullName || user?.firstName || user?.email?.split('@')[0] || 'Your account'
    const since = memberSince(user?.createdAt)

    // Every page's tour is unseen again; the dashboard starts with its own.
    const replay = () => {
        replayTours(supabase, user)
        navigate('/dashboard')
    }

    const handleSignOut = async () => {
        await signOut()
        navigate('/login', { replace: true })
    }

    return (
        <div className="flex flex-col gap-6">
            <PageTour id="profile" ready={tab === 'profile' && Boolean(profile.data)} />
            <Card className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:p-7">
                <PlayerAvatar name={displayName} photoUrl={user?.avatarUrl} size="lg" className="size-24! rounded-full! sm:size-28!" />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                        <h1 className="font-display text-3xl font-bold text-fi-strong sm:text-4xl">{displayName}</h1>
                        <Pill tone={user?.isAdmin ? 'accent' : 'neutral'}>{user?.isAdmin ? 'Admin' : moderator ? 'Moderator' : 'Member'}</Pill>
                        {user?.provider === 'google' && <Pill>Google account</Pill>}
                    </div>
                    <p className="text-[15px] text-fi-muted">
                        {user?.email}
                        {since && <span> · Member since {since}</span>}
                    </p>
                    {(user?.favoriteClub || user?.favoriteNation) && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                            {[user?.favoriteClub, user?.favoriteNation].filter(Boolean).map((t) => (
                                <span key={`${t.id}`} className="inline-flex items-center gap-2 rounded-full border border-fi-border bg-fi-inset py-1 pr-3 pl-1 text-sm text-fi-text">
                                    <CrestBadge team={{ name: t.name, crest: t.crest, tla: t.tla }} size="sm" className="size-6! rounded-full! p-0.5!" />
                                    {t.short_name || t.name}
                                </span>
                            ))}
                        </div>
                    )}
                </div>
                <div className="relative flex flex-wrap gap-2 self-start sm:self-center">
                    <Link
                        to={user?.isAdmin ? '/admin' : '/dashboard'}
                        className="inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-fi-link hover:text-fi-accent-light"
                    >
                        {user?.isAdmin ? 'Admin overview →' : 'Dashboard →'}
                    </Link>
                    {!user?.isAdmin && (
                        <Button data-tour="profile-replay" onClick={replay}>
                            <Compass className="size-4" aria-hidden="true" /> Replay tours
                        </Button>
                    )}
                    <Button onClick={handleSignOut}>
                        <LogOut className="size-4" aria-hidden="true" /> Sign out
                    </Button>
                </div>
            </Card>

            <div className="no-scrollbar -mx-1 overflow-x-auto px-1">
                <Segmented
                    options={TABS}
                    value={tab}
                    onChange={switchTab}
                    label="Profile sections"
                    className="self-start"
                    data-tour="profile-tabs"
                />
            </div>

            {tab === 'profile' && <ProfileDetails profile={profile} onDirty={onProfileDirty} />}
            {tab === 'profile' && <AppearanceSettings />}
            {tab === 'football' && <Favourites {...shared} />}
            {tab === 'football' && (
                <div className="flex flex-col gap-3">
                    <FollowingCard
                        title="Everything you follow"
                        limit={Infinity}
                        favourites={{ club: user?.favoriteClub?.id, national_team: user?.favoriteNation?.id }}
                    />
                    <p className="px-1 text-sm text-fi-muted">
                        Follow more from{' '}
                        <Link to="/teams" className="font-semibold text-fi-link hover:text-fi-accent-light">team</Link>,{' '}
                        <Link to="/players" className="font-semibold text-fi-link hover:text-fi-accent-light">player</Link> and{' '}
                        <Link to="/results" className="font-semibold text-fi-link hover:text-fi-accent-light">match</Link> pages.
                    </p>
                </div>
            )}
            {tab === 'notifications' && (
                <div className="flex max-w-2xl flex-col gap-3">
                    <NotificationSettings id="profile-notification-settings" />
                    <Link to="/notifications" className="px-1 text-sm font-semibold text-fi-link hover:text-fi-accent-light">
                        See your notifications →
                    </Link>
                </div>
            )}
            {tab === 'league' && <LeagueSettings profile={profile} onDirty={onLeagueDirty} />}
            {tab === 'security' && <Security {...shared} signOut={signOut} navigate={navigate} />}
            {tab === 'danger' && <DangerZone />}

            <p className="flex gap-5 px-1 text-sm">
                <Link to="/privacy" className="font-semibold text-fi-link hover:text-fi-accent-light">Privacy policy</Link>
                <Link to="/terms" className="font-semibold text-fi-link hover:text-fi-accent-light">Terms</Link>
            </p>
        </div>
    )
}

export default PersonalSettings
