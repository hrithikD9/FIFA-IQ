import React from 'react'
import { Link } from 'react-router-dom'
import ProbabilitySplit from '../football/ProbabilitySplit'
import { Card, Flag } from '../football/ui'
import { splitPercents } from '../../utils/football'

const outcomeOf = ({ home, away }) => (home > away ? 'home' : home < away ? 'away' : 'draw')

/** "Argentina to win 1–0" (the winner's goals first) or "a 1–1 draw". */
const pickText = ({ pick, pick_score: s, home_team, away_team }) =>
    pick === 'draw' ? `a ${s.home}–${s.away} draw` : pick === 'home' ? `${home_team} to win ${s.home}–${s.away}` : `${away_team} to win ${s.away}–${s.home}`

/** What was right and wrong about the pick, in words. */
const verdict = ({ pick, points, exact_points, result }) => {
    const word = pick === 'draw' || outcomeOf(result) === 'draw' ? 'result' : 'winner'
    if (points === exact_points) return `Right ${word}, right score.`
    return `${points > 0 ? `Right ${word}, wrong score.` : `Wrong ${word}.`} The exact score is worth ${exact_points}.`
}

/** One real match on the homepage: the model's pick before kick-off beside the result. Every text follows the data. */
const FinishedMatch = ({ match, leagueTo }) => {
    const { home_team, away_team, prediction: p, result, points } = match
    const date = new Date(`${match.date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    const [home, draw, away] = splitPercents(p.home, p.draw, p.away)
    return (
        <section className="flex flex-col gap-6" aria-labelledby="finished-match">
            <div>
                <h2 id="finished-match" className="font-display text-3xl font-bold text-fi-strong sm:text-4xl">
                    What the model said, and what happened
                </h2>
                <p className="mt-2 text-fi-muted">
                    {match.title}, {date}. Predicted using only matches played before it.
                </p>
            </div>

            <Card className="grid divide-y divide-fi-border @3xl:grid-cols-2 @3xl:divide-x @3xl:divide-y-0">
                <div className="flex min-w-0 flex-col gap-5 p-6 @3xl:p-8">
                    <h3 className="font-display text-lg font-semibold text-fi-strong">Before kick-off</h3>
                    <dl className="grid grid-cols-3 gap-3">
                        {[
                            [home_team, home, 'text-fi-accent-light'],
                            ['Draw', draw, 'text-fi-strong'],
                            [away_team, away, 'text-fi-opp'],
                        ].map(([label, percent, tone]) => (
                            <div key={label} className="flex min-w-0 flex-col-reverse justify-end">
                                <dt className="text-sm break-words text-fi-muted">{label}</dt>
                                <dd className={`font-display text-3xl font-bold tabular-nums @xs:text-4xl @3xl:text-5xl ${tone}`}>{percent}%</dd>
                            </div>
                        ))}
                    </dl>
                    <ProbabilitySplit home={p.home} draw={p.draw} away={p.away} homeLabel={home_team} awayLabel={away_team} compact />
                    <p className="mt-auto text-fi-text">
                        The model picked <strong className="font-semibold text-fi-strong">{pickText(match)}</strong>.
                    </p>
                </div>

                <div className="flex min-w-0 flex-col gap-5 p-6 @3xl:p-8">
                    <h3 className="font-display text-lg font-semibold text-fi-strong">Full time</h3>
                    <div className="flex items-center justify-between gap-3">
                        <span className="flex min-w-0 flex-1 flex-col items-start gap-2 font-semibold text-fi-strong">
                            <Flag name={home_team} size="lg" className="border border-fi-border" />
                            {home_team}
                        </span>
                        <span className="shrink-0 font-display text-5xl font-bold tabular-nums text-fi-strong @3xl:text-6xl">
                            {result.home}–{result.away}
                        </span>
                        <span className="flex min-w-0 flex-1 flex-col items-end gap-2 text-right font-semibold text-fi-strong">
                            <Flag name={away_team} size="lg" className="border border-fi-border" />
                            {away_team}
                        </span>
                    </div>
                    <p className="mt-auto text-fi-text">
                        <strong className={`font-semibold ${points > 0 ? 'text-fi-win' : 'text-fi-strong'}`}>
                            Worth {points} {points === 1 ? 'point' : 'points'}.
                        </strong>{' '}
                        {verdict(match)}
                    </p>
                </div>
            </Card>

            <Link to={leagueTo} className="inline-flex min-h-11 items-center self-start font-semibold text-fi-link hover:text-fi-accent-light">
                <span>
                    Pick against the model in the Fan vs AI{' '}
                    <span className="whitespace-nowrap">
                        League <span aria-hidden="true">→</span>
                    </span>
                </span>
            </Link>
        </section>
    )
}

export default FinishedMatch
