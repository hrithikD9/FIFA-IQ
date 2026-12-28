import React, { useState } from 'react'
import FanCard from '../fans/FanCard'
import { FanName, FanPhoto } from '../fans/FanName'
import { Card, EmptyState, PlayerAvatar } from '../football/ui'
import IqMark from './IqMark'

const CELL = 'px-2 py-2.5 sm:px-4'
const NUM = `${CELL} text-right tabular-nums`
const WIDE = 'hidden sm:table-cell' // phones have rank, player, per pick and points

const Progress = ({ graded, needed }) => (
    <span className="mt-1 flex items-center gap-2 text-xs font-normal whitespace-nowrap text-fi-muted">
        <span aria-hidden="true" className="h-1.5 w-10 overflow-hidden rounded-full bg-fi-strong/10 sm:w-20">
            <span className="block h-full rounded-full bg-fi-accent" style={{ width: `${(graded / needed) * 100}%` }} />
        </span>
        {graded} of {needed}
    </span>
)

/** `onOpen(row)` opens the fan card. Rows without a `public_id` have none: the model, and people who don't want to be linked to their row. */
const Row = ({ e, needed, onOpen }) => (
    <tr
        data-testid={e.is_you ? 'row-you' : e.is_model ? 'row-model' : undefined}
        className={`border-t border-fi-border ${e.is_you ? 'bg-fi-accent/10' : e.is_model ? 'bg-fi-opp/10' : ''}`}
    >
        <td className={`${CELL} font-display font-semibold text-fi-strong`}>{e.rank ?? <span className="text-fi-muted">–</span>}</td>
        <td className={`${CELL} max-sm:px-0`}>
            <span className="flex items-center gap-2.5 font-semibold text-fi-strong sm:gap-3">
                {e.is_model ? (
                    <IqMark />
                ) : e.public_id ? (
                    <FanPhoto onOpen={() => onOpen(e)} name={e.name} photoUrl={e.avatar_url} size="xs" />
                ) : (
                    <PlayerAvatar name={e.name} photoUrl={e.avatar_url} size="xs" />
                )}
                <span className="min-w-0 wrap-anywhere">
                    <span className="flex flex-wrap items-baseline gap-x-2">
                        {e.public_id ? <FanName onOpen={() => onOpen(e)}>{e.is_you ? 'You' : e.name}</FanName> : e.is_you ? 'You' : e.name}{' '}
                        {/* Your own name as the others see it, which can be "Anonymous fan". */}
                        {e.is_you && <span className="text-xs font-normal text-fi-muted">{e.name}</span>}
                    </span>
                    {needed ? <Progress graded={e.graded} needed={needed} /> : e.is_model && <span className="block text-xs font-normal text-fi-muted">Picks every match</span>}
                </span>
            </span>
        </td>
        <td className={`${NUM} font-semibold text-fi-strong`}>{e.points_per_pick?.toFixed(2) ?? '–'}</td>
        <td className={NUM}>{e.points}</td>
        <td className={`${NUM} ${WIDE}`}>{e.round_points}</td>
        <td className={`${NUM} ${WIDE} text-fi-muted`}>{e.picks}</td>
    </tr>
)

// Several people can be "Anonymous fan", without an id: they are told apart by their place.
const rows = (entries, props) => entries.map((e, i) => <Row key={e.is_model ? 'model' : e.is_you ? 'you' : (e.public_id ?? `row-${i}`)} e={e} {...props} />)

/**
 * Ranked by points per graded pick (the model picks every match, fans pick some), from `minGraded` graded picks; the others
 * are listed below. "You" and the FIFA-IQ model are highlighted. `onProfileChanged`: see FanCard.
 */
const Leaderboard = ({ ranked = [], unranked = [], minGraded = 10, onProfileChanged }) => {
    const [cardOf, setCardOf] = useState(null) // whose fan card is open
    if (!ranked.length && !unranked.length) {
        return <EmptyState title="No picks yet">Make the first pick of the season.</EmptyState>
    }
    return (
        <>
            <Card className="overflow-hidden">
                <table className="w-full text-sm" aria-label="Leaderboard">
                    <thead className="text-left text-xs text-fi-muted">
                        <tr>
                            <th scope="col" className={`${CELL} w-8 font-medium sm:w-12`}>
                                <span className="sr-only">Rank</span>
                            </th>
                            <th scope="col" className={`${CELL} font-medium max-sm:px-0`}>Player</th>
                            <th scope="col" aria-label="Points per pick" className={`${NUM} font-medium whitespace-nowrap`}>
                                Per pick
                            </th>
                            <th scope="col" className={`${NUM} font-medium`}>Points</th>
                            <th scope="col" className={`${NUM} ${WIDE} font-medium`}>This round</th>
                            <th scope="col" className={`${NUM} ${WIDE} font-medium`}>Picks</th>
                        </tr>
                    </thead>
                    {ranked.length > 0 && <tbody>{rows(ranked, { onOpen: setCardOf })}</tbody>}
                    {unranked.length > 0 && (
                        <tbody>
                            <tr className="border-t border-fi-border">
                                <th scope="rowgroup" colSpan={6} className="px-3 pt-4 pb-2 text-left text-xs font-medium text-fi-muted sm:px-4">
                                    Not ranked yet: {minGraded} finished picks needed
                                </th>
                            </tr>
                            {rows(unranked, { onOpen: setCardOf, needed: minGraded })}
                        </tbody>
                    )}
                </table>
            </Card>
            {cardOf && <FanCard row={cardOf} onClose={() => setCardOf(null)} onProfileChanged={onProfileChanged} />}
        </>
    )
}

export default Leaderboard
