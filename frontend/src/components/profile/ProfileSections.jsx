import React, { useEffect, useId, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Trophy, TriangleAlert, UserRound } from 'lucide-react'
import AvatarEditor from './AvatarEditor'
import SectionTitle from './SectionTitle'
import { Alert, TextField } from '../auth/Fields'
import { Button, Card, ErrorState, PlayerAvatar, Skeleton, Switch } from '../football/ui'
import { useToast } from '../useToast'
import { useAuth } from '../../context/useAuth'
import { deleteAccount, updateProfile } from '../../services/profileApi'
import { ANONYMOUS, BIO_MAX, LEADERBOARD_NAME_LIMITS, NAME_LIMITS, PUBLIC_PROFILE, bioError, nameError, squash } from '../../utils/profile'

const SaveRow = ({ dirty, saving, invalid, onDiscard }) => (
    <div className="flex items-center gap-3">
        <Button type="submit" variant="primary" disabled={!dirty || saving || invalid}>
            {saving ? 'Saving…' : 'Save changes'}
        </Button>
        {dirty && !saving && (
            <button type="button" onClick={onDiscard} className="min-h-11 text-sm font-semibold text-fi-muted hover:text-fi-strong">
                Discard
            </button>
        )}
    </div>
)

const Loading = () => (
    <Card className="flex flex-col gap-4 p-5 sm:p-6">
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-24 w-full" />
    </Card>
)

// -- Profile: photo, display name, bio ------------------------------------------------
export const ProfileDetails = ({ profile, onDirty }) => {
    const { user, refreshUser } = useAuth()
    const toast = useToast()
    const bioId = useId()
    const [edits, setEdits] = useState({})
    const [photoDirty, setPhotoDirty] = useState(false)
    const [saving, setSaving] = useState(false)
    const fullName = edits.full_name ?? profile.data?.full_name ?? user?.fullName ?? ''
    const bio = edits.bio ?? profile.data?.bio ?? ''
    const dirty = Object.keys(edits).length > 0
    const errors = { full_name: nameError(fullName, NAME_LIMITS, 'Display name'), bio: bioError(bio) }

    useEffect(() => onDirty(dirty || photoDirty), [dirty, photoDirty, onDirty])

    const save = async (e) => {
        e.preventDefault()
        if (saving || !dirty || errors.full_name || errors.bio) return
        setSaving(true)
        try {
            await updateProfile(edits)
            await refreshUser()
            profile.reload()
            setEdits({})
            toast.success('Profile updated', 'Your details were saved.')
        } catch (err) {
            toast.error('Update failed', err?.message || 'Unable to update your profile right now.')
        } finally {
            setSaving(false)
        }
    }

    if (profile.loading && !profile.data) return <Loading />
    if (profile.error) return <ErrorState error={profile.error} onRetry={profile.reload} />
    return (
        <Card className="flex flex-col gap-6 p-5 sm:p-6">
            <SectionTitle icon={UserRound} title="Profile" subtitle="Your photo and name are shown across FIFA-IQ" />
            <p className="max-w-xl text-sm leading-relaxed text-fi-muted">{PUBLIC_PROFILE}</p>
            <AvatarEditor onDirty={setPhotoDirty} />
            <form onSubmit={save} noValidate className="flex max-w-xl flex-col gap-4 border-t border-fi-border pt-6">
                <TextField
                    label="Display name"
                    autoComplete="name"
                    maxLength={80}
                    value={fullName}
                    error={edits.full_name !== undefined && errors.full_name}
                    onChange={(e) => setEdits({ ...edits, full_name: e.target.value })}
                />
                <TextField label="Email" value={user?.email ?? ''} readOnly disabled hint="Your sign-in email can’t be changed here." />
                <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-3">
                        <label htmlFor={bioId} className="text-sm font-medium text-fi-text">
                            Bio <span className="font-normal text-fi-muted">(optional)</span>
                        </label>
                        <span className={`text-xs tabular-nums ${errors.bio ? 'text-fi-loss' : 'text-fi-muted'}`}>
                            {bio.trim().length}/{BIO_MAX}
                        </span>
                    </div>
                    <textarea
                        id={bioId}
                        rows={3}
                        value={bio}
                        aria-invalid={Boolean(errors.bio)}
                        aria-describedby={errors.bio ? `${bioId}-error` : undefined}
                        placeholder="A line about you as a fan"
                        onChange={(e) => setEdits({ ...edits, bio: e.target.value })}
                        className={`w-full resize-y rounded-xl border bg-fi-inset px-4 py-3 text-[15px] text-fi-strong placeholder:text-fi-muted focus:outline-none ${
                            errors.bio ? 'border-fi-loss focus:border-fi-loss' : 'border-fi-border focus:border-fi-accent'
                        }`}
                    />
                    {errors.bio && (
                        <p id={`${bioId}-error`} className="text-xs text-fi-loss">
                            {errors.bio}
                        </p>
                    )}
                </div>
                <SaveRow dirty={dirty} saving={saving} invalid={Boolean(errors.full_name || errors.bio)} onDiscard={() => setEdits({})} />
            </form>
        </Card>
    )
}

// -- League: public name and visibility ------------------------------------------------
export const LeagueSettings = ({ profile, onDirty }) => {
    const { user } = useAuth()
    const toast = useToast()
    const [edits, setEdits] = useState({})
    const [saving, setSaving] = useState(false)
    const name = edits.leaderboard_name ?? profile.data?.leaderboard_name ?? ''
    const shown = edits.show_on_leaderboard ?? profile.data?.show_on_leaderboard ?? true
    const dirty = Object.keys(edits).length > 0
    const error = nameError(name, LEADERBOARD_NAME_LIMITS, 'Leaderboard name', false)
    // What others see comes from the server: it hides names with words that aren't allowed.
    const fallback = profile.data?.leaderboard_fallback || user?.fullName || 'your display name'
    const saved = edits.leaderboard_name == null && profile.data?.leaderboard_shown_as
    const preview = shown ? saved || squash(name) || fallback : ANONYMOUS
    const otherName = shown && preview !== fallback // then the server leaves out the photo, and the league numbers on the fan card

    useEffect(() => onDirty(dirty), [dirty, onDirty])

    const save = async (e) => {
        e.preventDefault()
        if (saving || !dirty || error) return
        setSaving(true)
        try {
            await updateProfile(edits)
            profile.reload()
            setEdits({})
            toast.success('League settings saved', shown ? `You appear as “${preview}”.` : `You appear as “${ANONYMOUS}”.`)
        } catch (err) {
            toast.error('Update failed', err?.message || 'Unable to save your league settings right now.')
        } finally {
            setSaving(false)
        }
    }

    if (profile.loading && !profile.data) return <Loading />
    if (profile.error) return <ErrorState error={profile.error} onRetry={profile.reload} />
    return (
        <Card className="flex flex-col gap-6 p-5 sm:p-6">
            <SectionTitle icon={Trophy} title="League" subtitle="How you appear on the Fan vs AI League leaderboard" />
            <form onSubmit={save} noValidate className="flex max-w-xl flex-col gap-5">
                <TextField
                    label="Public leaderboard name"
                    maxLength={40}
                    placeholder={fallback}
                    value={name}
                    hint="Optional. Your display name is used otherwise."
                    error={error}
                    disabled={!shown}
                    onChange={(e) => setEdits({ ...edits, leaderboard_name: e.target.value })}
                />
                <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-4 rounded-xl border border-fi-border bg-fi-inset px-4 py-3">
                        <span className="text-sm font-medium text-fi-text">Show me on the public leaderboard</span>
                        <Switch
                            checked={shown}
                            label="Show me on the public leaderboard"
                            onChange={(on) => setEdits({ ...edits, show_on_leaderboard: on })}
                        />
                    </div>
                    <p className="text-xs text-fi-muted">
                        {otherName
                            ? 'With another name, your row has no photo and isn’t linked to your profile. Your profile then shows no league results.'
                            : 'Your leaderboard name and photo are visible to other signed-in users.'}
                    </p>
                </div>
                <div className="flex items-center gap-3 rounded-xl border border-fi-border px-4 py-3">
                    <PlayerAvatar name={preview} photoUrl={shown && !otherName ? user?.avatarUrl : null} size="xs" />
                    <p className="min-w-0 text-sm text-fi-muted">
                        Others see you as <span className="font-semibold text-fi-strong">{preview}</span>
                    </p>
                </div>
                <SaveRow dirty={dirty} saving={saving} invalid={Boolean(error)} onDiscard={() => setEdits({})} />
            </form>
        </Card>
    )
}

// -- Danger zone: delete my account ------------------------------------------------------
export const DangerZone = () => {
    const { user, signOut } = useAuth()
    const toast = useToast()
    const navigate = useNavigate()
    const [typed, setTyped] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const ready = typed === 'DELETE'

    const remove = async (e) => {
        e.preventDefault()
        if (!ready || busy || user?.isAdmin) return
        setBusy(true)
        setError('')
        try {
            await deleteAccount()
            toast.success('Account deleted', 'Your data and login were removed.')
            await signOut().catch(() => {})
            navigate('/', { replace: true })
        } catch (err) {
            setError(err?.message || 'Your account couldn’t be deleted right now. Please try again.')
            setBusy(false)
        }
    }

    return (
        <Card className="flex flex-col gap-5 border-fi-loss/40 p-5 sm:p-6">
            <SectionTitle icon={TriangleAlert} tone="danger" title="Danger zone" subtitle="Delete your account" />
            <p className="max-w-xl text-sm leading-relaxed text-fi-muted">
                This permanently deletes your login, profile and photo, saved predictions, follows, notifications, league picks, and your
                match comments, likes and reports. It can’t be undone.
            </p>
            {user?.isAdmin ? (
                <Alert tone="info">Admin accounts can’t be deleted here. Ask another admin to remove your admin role first.</Alert>
            ) : (
                <form onSubmit={remove} noValidate className="flex max-w-xl flex-col gap-4">
                    {error && <Alert>{error}</Alert>}
                    <TextField
                        label="Type DELETE to confirm"
                        autoComplete="off"
                        value={typed}
                        onChange={(e) => setTyped(e.target.value)}
                    />
                    <Button
                        type="submit"
                        disabled={!ready || busy}
                        className="self-start border-fi-loss/60! bg-fi-loss/10! text-fi-loss! hover:bg-fi-loss/20!"
                    >
                        {busy ? 'Deleting…' : 'Delete my account'}
                    </Button>
                </form>
            )}
        </Card>
    )
}
