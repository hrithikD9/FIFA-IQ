import React, { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Heart, KeyRound, LogOut, MonitorSmartphone, Pencil, UserRound } from 'lucide-react'
import { Alert, PasswordField, PasswordRules, TextField } from '../components/auth/Fields'
import FollowingCard from '../components/follows/FollowingCard'
import { Button, Card, CrestBadge, Pill, PlayerAvatar, Segmented } from '../components/football/ui'
import NotificationSettings from '../components/notifications/NotificationSettings'
import { ClubStep, NationalStep } from '../components/onboarding/WizardSteps'
import { useToast } from '../components/useToast'
import { useAuth } from '../context/useAuth'
import { useFollows } from '../context/useFollows'
import { useApi } from '../hooks/useApi'
import { fetchTeams } from '../services/teamApi'
import { teamRef } from '../utils/onboarding'
import { isStrongPassword } from '../utils/password'

const TABS = [
    { value: 'profile', label: 'Profile' },
    { value: 'favourites', label: 'Favourites' },
    { value: 'following', label: 'Following' },
    { value: 'notifications', label: 'Notifications' },
    { value: 'security', label: 'Security' },
]

const SectionTitle = ({ icon, title, subtitle }) => {
    const Icon = icon
    return (
        <div className="flex items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-fi-accent/10 text-fi-accent">
                <Icon className="size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
                <h2 className="font-display text-xl font-semibold text-white">{title}</h2>
                {subtitle && <p className="text-[13px] text-fi-muted">{subtitle}</p>}
            </div>
        </div>
    )
}

const memberSince = (iso) =>
    iso ? new Date(iso).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) : null

// -- Profile -------------------------------------------------------------------

const ProfileDetails = ({ user, supabase, refreshUser, toast }) => {
    const meta = user?.user_metadata ?? {}
    const [edits, setEdits] = useState({})
    const fullName = edits.fullName ?? user?.fullName ?? ''
    const avatarUrl = edits.avatarUrl ?? meta.avatar_url ?? meta.picture ?? ''
    const [saving, setSaving] = useState(false)
    const dirty = Object.keys(edits).length > 0
    const nameError = fullName.trim().length < 2 ? 'Enter your name.' : ''
    const urlError = avatarUrl && !/^https:\/\//i.test(avatarUrl.trim()) ? 'Use an https:// image link.' : ''

    const save = async (e) => {
        e.preventDefault()
        if (saving || !dirty || nameError || urlError) return
        setSaving(true)
        try {
            const { error } = await supabase.auth.updateUser({
                data: { full_name: fullName.trim(), avatar_url: avatarUrl.trim() || null },
            })
            if (error) throw error
            await refreshUser()
            setEdits({})
            toast.success('Profile updated', 'Your details were saved.')
        } catch (err) {
            toast.error('Update failed', err?.message || 'Unable to update your profile right now.')
        } finally {
            setSaving(false)
        }
    }

    return (
        <Card className="flex flex-col gap-5 p-5 sm:p-6">
            <SectionTitle icon={UserRound} title="Profile details" subtitle="Shown across FIFA-IQ" />
            <form onSubmit={save} noValidate className="flex max-w-xl flex-col gap-4">
                <TextField
                    label="Full name"
                    autoComplete="name"
                    maxLength={80}
                    value={fullName}
                    error={dirty && nameError}
                    onChange={(e) => setEdits({ ...edits, fullName: e.target.value })}
                />
                <TextField label="Email" value={user?.email ?? ''} readOnly disabled hint="Your sign-in email can’t be changed here." />
                <div className="flex items-end gap-4">
                    <PlayerAvatar name={fullName || user?.email} photoUrl={urlError ? null : avatarUrl || null} size="md" />
                    <TextField
                        className="flex-1"
                        label="Profile photo URL"
                        type="url"
                        placeholder="https://…"
                        value={avatarUrl}
                        error={urlError}
                        hint="Optional. Your initials are used otherwise."
                        onChange={(e) => setEdits({ ...edits, avatarUrl: e.target.value })}
                    />
                </div>
                <div className="flex items-center gap-3">
                    <Button type="submit" variant="primary" disabled={!dirty || saving || Boolean(nameError || urlError)}>
                        {saving ? 'Saving…' : 'Save changes'}
                    </Button>
                    {dirty && (
                        <button type="button" onClick={() => setEdits({})} className="text-sm font-semibold text-fi-muted hover:text-white">
                            Discard
                        </button>
                    )}
                </div>
            </form>
        </Card>
    )
}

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
            <p className="mt-1 truncate font-display text-xl font-semibold text-white">{team?.name ?? 'Not chosen yet'}</p>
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
                    A new favourite is followed automatically. Your old one stays in{' '}
                    <Link to="/profile?tab=following" className="font-semibold text-fi-link hover:text-fi-accent-light">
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
    const { user, supabase, refreshUser, signOut } = useAuth()
    const toast = useToast()
    const navigate = useNavigate()
    const [params, setParams] = useSearchParams()
    const tab = TABS.some((t) => t.value === params.get('tab')) ? params.get('tab') : 'profile'
    const shared = { user, supabase, refreshUser, toast }

    const displayName = user?.fullName || user?.firstName || user?.email?.split('@')[0] || 'Your account'
    const since = memberSince(user?.createdAt)

    const handleSignOut = async () => {
        await signOut()
        navigate('/login', { replace: true })
    }

    return (
        <div className="flex flex-col gap-6">
            <Card className="relative flex flex-col gap-5 overflow-hidden p-5 sm:flex-row sm:items-center sm:p-7">
                <div
                    className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(169,180,255,0.10),transparent_55%)]"
                    aria-hidden="true"
                />
                <PlayerAvatar name={displayName} photoUrl={user?.avatarUrl} size="lg" className="relative size-24! rounded-full! sm:size-28!" />
                <div className="relative flex min-w-0 flex-1 flex-col gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                        <h1 className="font-display text-3xl font-bold text-white sm:text-4xl">{displayName}</h1>
                        <Pill tone={user?.isAdmin ? 'accent' : 'neutral'}>{user?.isAdmin ? 'Admin' : 'Member'}</Pill>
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
                <div className="relative flex gap-2 self-start sm:self-center">
                    <Link
                        to={user?.isAdmin ? '/admin' : '/dashboard'}
                        className="inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-fi-link hover:text-fi-accent-light"
                    >
                        {user?.isAdmin ? 'Admin overview →' : 'Dashboard →'}
                    </Link>
                    <Button onClick={handleSignOut}>
                        <LogOut className="size-4" aria-hidden="true" /> Sign out
                    </Button>
                </div>
            </Card>

            <div className="no-scrollbar -mx-1 overflow-x-auto px-1">
                <Segmented
                    options={TABS}
                    value={tab}
                    onChange={(value) => setParams(value === 'profile' ? {} : { tab: value }, { replace: true })}
                    label="Profile sections"
                    className="self-start"
                />
            </div>

            {tab === 'profile' && <ProfileDetails {...shared} />}
            {tab === 'favourites' && <Favourites {...shared} />}
            {tab === 'following' && (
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
            {tab === 'security' && <Security {...shared} signOut={signOut} navigate={navigate} />}
        </div>
    )
}

export default PersonalSettings
