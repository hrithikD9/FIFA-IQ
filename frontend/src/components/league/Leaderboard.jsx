import React from 'react'
import { Card, EmptyState, Pill, PlayerAvatar } from '../football/ui'

const Row = ({ e }) => (
    <tr
        data-testid={e.is_you ? 'row-you' : e.is_model ? 'row-model' : undefined}
        className={`border-t border-fi-border ${e.is_you ? 'bg-fi-accent/10' : e.is_model ? 'bg-fi-opp/10' : ''}`}
    >
        <td className="px-4 py-3 text-fi-muted">{e.rank ?? '–'}</td>
        <td className="px-4 py-3">
            <span className="flex items-center gap-2 font-medium text-fi-strong">
                {!e.is_model && <PlayerAvatar name={e.name} photoUrl={e.avatar_url} size="xs" />}
                {e.name}
                {e.is_you && <Pill tone="accent">You</Pill>}
                {e.is_model && <Pill tone="opp">Model</Pill>}
            </span>
        </td>
        <td className="px-4 py-3 text-right font-semibold text-fi-strong">{e.points_per_pick?.toFixed(2) ?? '–'}</td>
        <td className="px-4 py-3 text-right">{e.points}</td>
        <td className="px-4 py-3 text-right">{e.round_points}</td>
        <td className="px-4 py-3 text-right text-fi-muted">{e.picks}</td>
    </tr>
)

const Head = () => (
    <thead className="text-left text-xs text-fi-muted">
        <tr>
            <th className="px-4 py-3 font-medium">#</th>
            <th className="px-4 py-3 font-medium">Player</th>
            <th className="px-4 py-3 text-right font-medium">Points per pick</th>
            <th className="px-4 py-3 text-right font-medium">Points</th>
            <th className="px-4 py-3 text-right font-medium">This round</th>
            <th className="px-4 py-3 text-right font-medium">Picks</th>
        </tr>
    </thead>
)

/**
 * Ranked by points per graded pick (the model picks every match, fans pick some),
 * from `minGraded` graded picks; others are listed below as "Not ranked yet".
 * "You" and the FIFA-IQ model are highlighted.
 */
const Leaderboard = ({ ranked = [], unranked = [], minGraded = 10 }) => {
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
                            <Row key={e.is_model ? 'model' : `r-${e.name}`} e={e} />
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
                                <Row key={e.is_model ? 'model' : `u-${e.name}`} e={e} />
                            ))}
                        </tbody>
                    </table>
                </Card>
            )}
        </div>
    )
}

export default Leaderboard
