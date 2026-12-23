import React from 'react'
import { Link } from 'react-router-dom'
import { Bell, X } from 'lucide-react'
import { Button, Card, CrestBadge, Eyebrow, PlayerAvatar, Skeleton } from '../football/ui'
import { useFollows } from '../../context/useFollows'
import { usePlayerPhotos } from '../../hooks/usePlayerPhotos'
import { playerPath } from '../../utils/football'

const GROUPS = [
    { type: 'club', label: 'Clubs' },
    { type: 'national_team', label: 'National teams' },
    { type: 'player', label: 'Players' },
]

const linkFor = (f) => {
    if (f.entity_type === 'club') return { to: `/teams/${f.entity_id}` }
    if (f.entity_type === 'player') return { to: playerPath(f.entity_id, f.meta?.team_id) }
    // National-team profiles aren't on the free data tier: open the predictor instead.
    return { to: '/predict', state: { home: f.name } }
}

const FollowRow = ({ follow, photoUrl, favourite, onUnfollow, busy }) => {
    const { to, state } = linkFor(follow)
    return (
        <li className="flex items-center gap-2">
            <Link
                to={to}
                state={state}
                className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl px-2 hover:bg-fi-strong/[0.03]"
            >
                {follow.entity_type === 'player' ? (
                    <PlayerAvatar name={follow.name} photoUrl={follow.crest || photoUrl} size="xs" />
                ) : (
                    <CrestBadge team={{ name: follow.name, crest: follow.crest }} size="sm" />
                )}
                <span className="min-w-0 flex-1 truncate text-sm font-semibold text-fi-strong">{follow.name}</span>
                {favourite && <span className="text-[10px] font-bold uppercase tracking-wider text-fi-accent">Favourite</span>}
            </Link>
            <button
                type="button"
                onClick={onUnfollow}
                disabled={busy}
                aria-label={`Unfollow ${follow.name}`}
                title={`Unfollow ${follow.name}`}
                className="grid size-9 shrink-0 place-items-center rounded-lg text-fi-muted hover:bg-fi-loss/10 hover:text-fi-loss disabled:opacity-50"
            >
                <X className="size-4" aria-hidden="true" />
            </button>
        </li>
    )
}

/**
 * Everything the user follows, grouped, with quick links and unfollow.
 * `favourites` ({ club, national_team } ids) marks the current favourites; `limit` caps each group.
 */
const FollowingCard = ({ favourites = null, limit = 6, title = 'Following' }) => {
    const { status, follows, toggle, isPending, reload } = useFollows()
    // Players followed before a photo was known get one looked up now.
    const photos = usePlayerPhotos(
        (follows ?? [])
            .filter((f) => f.entity_type === 'player' && !f.crest)
            .map((f) => ({ id: f.entity_id, name: f.name, team: f.meta?.team_name })),
    )
    if (status === 'unavailable') return null
    const isFavourite = (f) => (favourites ? favourites[f.entity_type] === f.entity_id : Boolean(f.meta?.favourite))

    return (
        <Card className="flex flex-col gap-4 p-5">
            <div className="flex items-center justify-between gap-3">
                <p className="flex items-center gap-2 font-display text-lg font-semibold text-fi-strong">
                    <Bell className="size-4 text-fi-accent" aria-hidden="true" /> {title}
                </p>
                {status === 'ready' && <span className="text-sm text-fi-muted">{follows.length}</span>}
            </div>

            {status === 'loading' && <Skeleton className="h-32" />}

            {status === 'error' && (
                <div role="alert" className="flex flex-col items-start gap-3">
                    <p className="text-sm text-fi-muted">Couldn’t load what you follow.</p>
                    <Button onClick={reload} className="min-h-9 text-xs">
                        Try again
                    </Button>
                </div>
            )}

            {status === 'ready' && follows.length === 0 && (
                <p className="text-sm leading-relaxed text-fi-muted">
                    You’re not following anything yet. Use the <span className="font-semibold text-fi-text">Follow</span> button on any
                    team, player or match page to get updates.
                </p>
            )}

            {status === 'ready' &&
                GROUPS.map(({ type, label }) => {
                    const items = follows.filter((f) => f.entity_type === type)
                    if (!items.length) return null
                    return (
                        <section key={type} aria-label={label} className="flex flex-col gap-1">
                            <Eyebrow className="px-2">{label}</Eyebrow>
                            <ul className="flex flex-col">
                                {items.slice(0, limit).map((f) => (
                                    <FollowRow
                                        key={f.entity_id}
                                        follow={f}
                                        photoUrl={photos[f.entity_id]}
                                        favourite={isFavourite(f)}
                                        busy={isPending(f.entity_type, f.entity_id)}
                                        onUnfollow={() => toggle(f)}
                                    />
                                ))}
                            </ul>
                            {items.length > limit && (
                                <Link to="/profile?tab=following" className="px-2 text-xs font-semibold text-fi-link hover:text-fi-accent-light">
                                    and {items.length - limit} more →
                                </Link>
                            )}
                        </section>
                    )
                })}
        </Card>
    )
}

export default FollowingCard
