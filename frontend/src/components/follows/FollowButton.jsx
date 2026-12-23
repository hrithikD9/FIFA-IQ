import React from 'react'
import { Check, Plus } from 'lucide-react'
import { useFollows } from '../../context/useFollows'

const SIZES = {
    sm: 'min-h-9 gap-1.5 px-3 text-xs',
    md: 'min-h-11 gap-2 px-4 text-sm',
}

/**
 * Follow / Following toggle for a club, national team or player.
 * Hidden when following isn't available (signed out or outside the app shell).
 */
const FollowButton = ({ type, id, name, crest = null, meta = {}, size = 'md', className = '' }) => {
    const { status, isFollowing, isPending, toggle } = useFollows()
    if (status === 'unavailable' || !id || !name) return null

    const following = isFollowing(type, id)
    const busy = status === 'loading' || isPending(type, id)
    const Icon = following ? Check : Plus

    return (
        <button
            type="button"
            aria-pressed={following}
            data-tour="follow"
            aria-label={`${following ? 'Unfollow' : 'Follow'} ${name}`}
            title={following ? `Following ${name}: click to unfollow` : `Get updates about ${name}`}
            disabled={busy}
            onClick={() => toggle({ entity_type: type, entity_id: id, name, crest, meta })}
            className={`group inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-xl border font-semibold transition-colors disabled:cursor-wait disabled:opacity-60 ${SIZES[size] ?? SIZES.md} ${
                following
                    ? 'border-fi-accent/40 bg-fi-accent/15 text-fi-accent-light hover:border-fi-loss/50 hover:bg-fi-loss/10 hover:text-fi-loss'
                    : 'border-fi-accent bg-fi-accent text-fi-on-accent hover:bg-fi-accent-hover'
            } ${className}`}
        >
            <Icon className="size-4" aria-hidden="true" />
            {following ? (
                <>
                    <span className="group-hover:hidden">Following</span>
                    <span className="hidden group-hover:inline">Unfollow</span>
                </>
            ) : (
                'Follow'
            )}
        </button>
    )
}

export default FollowButton
