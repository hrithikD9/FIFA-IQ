import React from 'react'
import { Card, EmptyState, Pill } from '../football/ui'

/** Season standings; "You" and the FIFA-IQ model are highlighted. */
const Leaderboard = ({ entries }) => {
    if (!entries?.length) {
        return <EmptyState title="No picks yet">Make the first pick of the season.</EmptyState>
    }
    return (
        <Card className="overflow-x-auto">
            <table className="w-full text-sm">
                <thead className="text-left text-xs text-fi-muted">
                    <tr>
                        <th className="px-4 py-3 font-medium">#</th>
                        <th className="px-4 py-3 font-medium">Player</th>
                        <th className="px-4 py-3 text-right font-medium">This round</th>
                        <th className="px-4 py-3 text-right font-medium">Season</th>
                        <th className="px-4 py-3 text-right font-medium">Exact</th>
                        <th className="px-4 py-3 text-right font-medium">Picks</th>
                    </tr>
                </thead>
                <tbody>
                    {entries.map((e) => (
                        <tr
                            key={e.is_model ? 'model' : `${e.rank}-${e.name}`}
                            data-testid={e.is_you ? 'row-you' : e.is_model ? 'row-model' : undefined}
                            className={`border-t border-fi-border ${e.is_you ? 'bg-fi-accent/10' : e.is_model ? 'bg-fi-opp/10' : ''}`}
                        >
                            <td className="px-4 py-3 text-fi-muted">{e.rank}</td>
                            <td className="px-4 py-3">
                                <span className="flex items-center gap-2 font-medium text-white">
                                    {e.name}
                                    {e.is_you && <Pill tone="accent">You</Pill>}
                                    {e.is_model && <Pill tone="opp">AI</Pill>}
                                </span>
                            </td>
                            <td className="px-4 py-3 text-right">{e.round_points}</td>
                            <td className="px-4 py-3 text-right font-semibold text-white">{e.points}</td>
                            <td className="px-4 py-3 text-right">{e.exact}</td>
                            <td className="px-4 py-3 text-right text-fi-muted">{e.picks}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </Card>
    )
}

export default Leaderboard
