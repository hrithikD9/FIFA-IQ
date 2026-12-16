import React from 'react'
import { Card, EmptyState } from '../football/ui'

const CELL = 'px-2 py-3 sm:px-4'
const Result = ({ result }) => (result ? `${result.home}–${result.away}` : <span className="text-fi-muted">pending</span>)
const SIDE = { home: 'Home', draw: 'Draw', away: 'Away' }

const PickCell = ({ value }) =>
    value ? (
        <>
            <span className="whitespace-nowrap">
                {SIDE[value.pick]}
                {value.score && ` ${value.score.home}–${value.score.away}`}
            </span>
            <span className="block whitespace-nowrap text-xs text-fi-muted sm:ml-2 sm:inline">
                {value.points == null ? 'pending' : `${value.points} pts`}
            </span>
        </>
    ) : (
        <span className="text-fi-muted">—</span>
    )

/** Last round's matches: the result, your pick and the model's, with points. */
const LastRoundTable = ({ round }) => {
    if (!round?.matches?.length) {
        return (
            <EmptyState title="No finished round yet">
                Once a Monday-to-Sunday round is over, its results and your picks against the model's show here.
            </EmptyState>
        )
    }
    return (
        <Card className="overflow-x-auto">
            <table className="w-full text-sm">
                <thead className="text-left text-xs text-fi-muted">
                    <tr>
                        <th scope="col" className={`${CELL} font-medium`}>Match</th>
                        <th scope="col" className={`${CELL} hidden font-medium sm:table-cell`}>
                            Result
                        </th>
                        <th scope="col" className={`${CELL} font-medium`}>You</th>
                        <th scope="col" className={`${CELL} font-medium`}>FIFA-IQ model</th>
                    </tr>
                </thead>
                <tbody>
                    {round.matches.map((m) => (
                        <tr key={m.external_match_id} className="border-t border-fi-border">
                            <td className={`${CELL} text-fi-strong [overflow-wrap:anywhere]`}>
                                {m.home_team} vs {m.away_team}
                                {/* Phones: the result sits under the match instead of in its own column. */}
                                <span className="mt-0.5 block font-semibold sm:hidden">
                                    <Result result={m.result} />
                                </span>
                            </td>
                            <td className={`${CELL} hidden whitespace-nowrap font-semibold text-fi-strong sm:table-cell`}>
                                <Result result={m.result} />
                            </td>
                            <td className={CELL}>
                                <PickCell value={m.you} />
                            </td>
                            <td className={CELL}>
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
