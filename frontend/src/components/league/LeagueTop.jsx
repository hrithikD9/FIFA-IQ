import React from 'react'
import { ordinal } from '../../utils/football'
import { Card, PlayerAvatar, Skeleton } from '../football/ui'
import IqMark from './IqMark'

const words = (duel) => {
    if (!duel) return 'Your points against the model can’t be shown right now.'
    const { matches, you, model } = duel
    if (!matches) return 'Your points against the model start with your first finished pick.'
    const on = `Points on the ${matches === 1 ? 'match' : `${matches} matches`} you picked.`
    if (you === model) return `${on} ${you ? 'Level.' : 'No points for either of you yet.'}`
    return `${on} ${you > model ? `You lead by ${you - model}.` : `The model leads by ${model - you}.`}`
}

const Side = ({ label, tone, points, picture, end = false }) => (
    <div className={`flex items-center gap-3 ${end ? 'flex-row-reverse text-right' : ''}`}>
        {picture}
        <p>
            <span className={`block text-sm font-semibold ${tone}`}>{label}</span>{' '}
            <span className="block font-display text-5xl leading-none font-bold tabular-nums text-fi-strong">{points ?? '–'}</span>
        </p>
    </div>
)

/** You against the model, scored only on the matches you picked (the fair comparison). `duel` is null if it couldn't be loaded. */
export const Versus = ({ duel, player }) => {
    const counted = Boolean(duel?.matches)
    const level = counted && duel.you === duel.model
    return (
        <Card role="region" aria-label="You against the model" className="flex flex-col gap-4 p-5 sm:p-7">
            <div className="flex items-center justify-between gap-4">
                <Side label="You" tone="text-fi-accent-light" points={duel?.you} picture={<PlayerAvatar name={player.name} photoUrl={player.photo} />} />
                <Side label="Model" tone="text-fi-opp" points={duel?.model} picture={<IqMark size="lg" />} end />
            </div>
            <div data-testid="versus-bar" aria-hidden="true" className="flex h-2.5 gap-1 overflow-hidden rounded-full bg-fi-strong/10">
                {counted && (level || duel.you > 0) && <span className="rounded-full bg-fi-accent" style={{ flexGrow: level ? 1 : duel.you }} />}
                {counted && (level || duel.model > 0) && <span className="rounded-full bg-fi-opp" style={{ flexGrow: level ? 1 : duel.model }} />}
            </div>
            <p className="text-sm text-fi-muted">{words(duel)}</p>
        </Card>
    )
}

const RankInside = ({ board }) => {
    if (!board) return <p className="text-sm text-fi-muted">Your rank can’t be shown right now.</p>
    const me = [...board.ranked, ...board.unranked].find((e) => e.is_you)
    if (me?.rank) {
        return (
            <>
                <p className="text-sm font-semibold text-fi-accent-light">Your rank</p>
                <p className="font-display text-2xl font-bold text-fi-strong">
                    <span className="text-5xl leading-none">{ordinal(me.rank)}</span> of {board.ranked.length}
                </p>
                <p className="text-sm text-fi-muted">{me.points_per_pick.toFixed(2)} points per finished pick</p>
            </>
        )
    }
    const needed = board.min_graded
    const graded = me?.graded ?? 0
    const missing = needed - graded
    return (
        <>
            <p className="font-semibold text-fi-strong">{missing === 1 ? 'One more finished pick and you get a rank' : `${missing}${graded ? ' more' : ''} finished picks and you get a rank`}</p>
            <div aria-hidden="true" className="flex gap-1.5">
                {Array.from({ length: needed }, (_, i) => (
                    <span key={i} className={`h-2.5 min-w-0 flex-1 rounded-sm border ${i < graded ? 'border-fi-accent bg-fi-accent' : 'border-fi-muted/60'}`} />
                ))}
            </div>
            <p className="text-sm text-fi-muted">
                {graded} of {needed} finished
            </p>
        </>
    )
}

/** The rank, or how many finished picks are still missing for one. `board` is null if it couldn't be loaded. */
export const Rank = ({ board }) => (
    <Card role="region" aria-label="Your rank" className="flex flex-col justify-center gap-3 p-5 sm:p-7">
        <RankInside board={board} />
    </Card>
)

/** The top of the league page. `me` and `board` are its queries. */
const LeagueTop = ({ me, board, player }) => (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        {me.data || me.error ? <Versus duel={me.data?.head_to_head ?? null} player={player} /> : <Skeleton className="h-[186px]" />}
        {board.data || board.error ? <Rank board={board.data} /> : <Skeleton className="h-[134px] lg:h-auto" />}
    </div>
)

export default LeagueTop
