import React, { useState } from 'react'
import FanCard from '../fans/FanCard'
import { FanName, FanPhoto } from '../fans/FanName'
import { Card, EmptyState, Pill, PlayerAvatar } from '../football/ui'

// Below `sm` the table must fit a 360px screen: tighter cells, short headers, no avatars.
const CELL = 'px-2 py-3 sm:px-4'
const NUM = `${CELL} text-right tabular-nums`

/** `onOpen(publicId)` opens the fan card. Rows without a `public_id` have none: the model, and people who don't want to be linked to their row. */
const Row = ({ e, onOpen }) => (
    <tr
        data-testid={e.is_you ? 'row-you' : e.is_model ? 'row-model' : undefined}
        className={`border-t border-fi-border ${e.is_you ? 'bg-fi-accent/10' : e.is_model ? 'bg-fi-opp/10' : ''}`}
    >
        <td className={`${CELL} text-fi-muted`}>{e.rank ?? '–'}</td>
        <td className={CELL}>
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-fi-strong [overflow-wrap:anywhere]">
                {!e.is_model && (
                    <span className="hidden sm:inline-flex">
                        {e.public_id ? (
                            <FanPhoto onOpen={() => onOpen(e.public_id)} name={e.name} photoUrl={e.avatar_url} size="xs" />
                        ) : (
                            <PlayerAvatar name={e.name} photoUrl={e.avatar_url} size="xs" />
                        )}
                    </span>
                )}
                {e.public_id ? <FanName onOpen={() => onOpen(e.public_id)}>{e.name}</FanName> : e.name}
                {e.is_you && <Pill tone="accent">You</Pill>}
                {e.is_model && <Pill tone="opp">Model</Pill>}
            </span>
        </td>
        <td className={`${NUM} font-semibold text-fi-strong`}>{e.points_per_pick?.toFixed(2) ?? '–'}</td>
        <td className={NUM}>{e.points}</td>
        <td className={NUM}>{e.round_points}</td>
        <td className={`${NUM} text-fi-muted`}>{e.picks}</td>
    </tr>
)

/** A column header: the short label on phones, the full one from `sm`; screen readers always get the full one. */
const Th = ({ full, short = full, right = true }) => (
    <th scope="col" className={`${CELL} whitespace-nowrap font-medium ${right ? 'text-right' : ''}`}>
        <abbr title={full} aria-hidden="true" className="no-underline sm:hidden">
            {short}
        </abbr>
        <span className="sr-only sm:not-sr-only">{full}</span>
    </th>
)

const Head = () => (
    <thead className="text-left text-xs text-fi-muted">
        <tr>
            <Th full="#" right={false} />
            <Th full="Player" right={false} />
            <Th full="Points per pick" short="Per pick" />
            <Th full="Points" short="Pts" />
            <Th full="This round" short="Round" />
            <Th full="Picks" />
        </tr>
    </thead>
)

/**
 * Ranked by points per graded pick (the model picks every match, fans pick some),
 * from `minGraded` graded picks; others are listed below as "Not ranked yet".
 * "You" and the FIFA-IQ model are highlighted. `onProfileChanged`: see FanCard.
 */
const Leaderboard = ({ ranked = [], unranked = [], minGraded = 10, onProfileChanged }) => {
    const [cardOf, setCardOf] = useState(null) // whose fan card is open
    if (!ranked.length && !unranked.length) {
        return <EmptyState title="No picks yet">Make the first pick of the season.</EmptyState>
    }
    return (
        <div className="flex flex-col gap-4">
            <Card className="overflow-x-auto">
                <table className="w-full text-sm" aria-label="Ranked players">
                    <Head />
                    <tbody>
                        {ranked.map((e) => (
                            <Row key={e.is_model ? 'model' : `r-${e.name}`} e={e} onOpen={setCardOf} />
                        ))}
                    </tbody>
                </table>
                {!ranked.length && <p className="px-4 pb-4 text-sm text-fi-muted">Nobody has {minGraded} graded picks yet.</p>}
            </Card>
            {unranked.length > 0 && (
                <Card className="overflow-x-auto">
                    <p className="px-4 pt-4 text-sm font-semibold text-fi-strong">Not ranked yet</p>
                    <p className="px-4 text-xs text-fi-muted">Players appear in the ranking after {minGraded} graded picks.</p>
                    <table className="w-full text-sm" aria-label="Not ranked yet">
                        <Head />
                        <tbody>
                            {unranked.map((e) => (
                                <Row key={e.is_model ? 'model' : `u-${e.name}`} e={e} onOpen={setCardOf} />
                            ))}
                        </tbody>
                    </table>
                </Card>
            )}
            {cardOf && <FanCard publicId={cardOf} onClose={() => setCardOf(null)} onProfileChanged={onProfileChanged} />}
        </div>
    )
}

export default Leaderboard
