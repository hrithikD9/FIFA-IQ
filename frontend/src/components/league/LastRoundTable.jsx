import React from 'react'
import { Card, EmptyState } from '../football/ui'

const SIDE = { home: 'Home', draw: 'Draw', away: 'Away' }

const PickCell = ({ value }) =>
    value ? (
        <>
            {SIDE[value.pick]}
            {value.score && ` ${value.score.home}–${value.score.away}`}
            <span className="ml-2 text-xs text-fi-muted">{value.points == null ? 'pending' : `${value.points} pts`}</span>
        </>
    ) : (
        <span className="text-fi-muted">—</span>
    )

/** Last round's matches: the result, your pick and the model's, with points. */
const LastRoundTable = ({ round }) => {
    if (!round?.matches?.length) {
        return <EmptyState title="Nothing from last round">Graded picks from last week will show here.</EmptyState>
    }
    return (
        <Card className="overflow-x-auto">
            <table className="w-full text-sm">
                <thead className="text-left text-xs text-fi-muted">
                    <tr>
                        <th className="px-4 py-3 font-medium">Match</th>
                        <th className="px-4 py-3 font-medium">Result</th>
                        <th className="px-4 py-3 font-medium">You</th>
                        <th className="px-4 py-3 font-medium">FIFA-IQ model</th>
                    </tr>
                </thead>
                <tbody>
                    {round.matches.map((m) => (
                        <tr key={m.external_match_id} className="border-t border-fi-border">
                            <td className="px-4 py-3 text-fi-strong">
                                {m.home_team} vs {m.away_team}
                            </td>
                            <td className="px-4 py-3 font-semibold text-fi-strong">
                                {m.result ? `${m.result.home}–${m.result.away}` : <span className="text-fi-muted">pending</span>}
                            </td>
                            <td className="px-4 py-3">
                                <PickCell value={m.you} />
                            </td>
                            <td className="px-4 py-3">
                                <PickCell value={m.model} />
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </Card>
    )
}

export default LastRoundTable
