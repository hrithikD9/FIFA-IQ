import React, { useState } from 'react'
import { Check, Lock } from 'lucide-react'
import { Button, Card, CrestBadge, Inset, Pill, Segmented } from '../football/ui'
import { formatKickoff, formatMatchDate, splitPercents } from '../../utils/football'
import { pickLabel, teamName } from './labels'

const outcomeOf = (home, away) => (home > away ? 'home' : home < away ? 'away' : 'draw')

const goals = (value) => (value === '' ? null : Math.max(0, Math.min(20, Number(value))))

const ScoreInput = ({ label, value, onChange, disabled }) => (
    <input
        type="number"
        min="0"
        max="20"
        inputMode="numeric"
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="h-11 w-16 rounded-xl border border-fi-border bg-fi-inset text-center font-display text-lg text-fi-strong focus:border-fi-accent focus:outline-none disabled:opacity-50"
    />
)

/** One fixture: your pick (result and optional score) beside the model's pick and reason. */
const PickCard = ({ fixture, onSave, now }) => {
    const { match, you, model } = fixture
    const [openedAt] = useState(() => Date.now())
    const locked = new Date(match.utc_date).getTime() <= (now ?? openedAt)
    const [pick, setPick] = useState(you?.pick ?? null)
    const [home, setHome] = useState(you?.score ? String(you.score.home) : '')
    const [away, setAway] = useState(you?.score ? String(you.score.away) : '')
    const [state, setState] = useState({ saving: false, error: '', saved: false })

    const hasScore = home !== '' && away !== ''
    const setScore = (side, value) => {
        const next = side === 'home' ? { home: value, away } : { home, away: value }
        side === 'home' ? setHome(value) : setAway(value)
        if (next.home !== '' && next.away !== '') setPick(outcomeOf(Number(next.home), Number(next.away)))
    }
    const choosePick = (value) => {
        setPick(value)
        if (hasScore && outcomeOf(Number(home), Number(away)) !== value) {
            setHome('')
            setAway('')
        }
    }
    const save = async () => {
        setState({ saving: true, error: '', saved: false })
        try {
            await onSave({ matchId: match.id, pick, homeGoals: hasScore ? goals(home) : null, awayGoals: hasScore ? goals(away) : null })
            setState({ saving: false, error: '', saved: true })
        } catch (err) {
            setState({ saving: false, error: err.message || 'Could not save your pick.', saved: false })
        }
    }

    const options = [
        { value: 'home', label: teamName(match.home_team) },
        { value: 'draw', label: 'Draw' },
        { value: 'away', label: teamName(match.away_team) },
    ]

    return (
        <Card className="flex flex-col gap-5 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-fi-strong">
                    {match.competition?.name} · {formatMatchDate(match.utc_date)} · {formatKickoff(match.utc_date)}
                </span>
                {locked ? (
                    <Pill tone="loss">
                        <Lock className="size-3.5" aria-hidden="true" /> Picks locked
                    </Pill>
                ) : (
                    <Pill tone="neutral">Locks at kick-off</Pill>
                )}
            </div>

            <div className="flex items-center justify-center gap-4">
                <CrestBadge team={match.home_team} size="md" />
                <p className="font-display text-lg font-semibold text-fi-strong">
                    {teamName(match.home_team)} <span className="text-fi-muted">vs</span> {teamName(match.away_team)}
                </p>
                <CrestBadge team={match.away_team} size="md" />
            </div>

            <div className="grid gap-4 md:grid-cols-2">
                <Inset className="flex flex-col gap-3 p-4">
                    <p className="text-xs font-semibold tracking-wide text-fi-muted uppercase">Your pick</p>
                    <Segmented options={options} value={pick} onChange={locked ? () => {} : choosePick} label="Your result pick" data-tour="league-pick" />
                    <div className="flex items-center gap-2 text-sm text-fi-muted">
                        <span>Exact score (optional)</span>
                        <ScoreInput label={`${teamName(match.home_team)} goals`} value={home} onChange={(v) => setScore('home', v)} disabled={locked} />
                        <span aria-hidden="true">–</span>
                        <ScoreInput label={`${teamName(match.away_team)} goals`} value={away} onChange={(v) => setScore('away', v)} disabled={locked} />
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                        <Button variant="primary" onClick={save} disabled={locked || !pick || state.saving}>
                            {state.saving ? 'Saving…' : you ? 'Update pick' : 'Save pick'}
                        </Button>
                        {state.saved && (
                            <span className="inline-flex items-center gap-1.5 text-sm text-fi-win">
                                <Check className="fi-tick size-4" aria-hidden="true" /> Saved
                            </span>
                        )}
                        {state.error && (
                            <span role="alert" className="text-sm text-fi-loss">
                                {state.error}
                            </span>
                        )}
                    </div>
                    <p className="text-xs text-fi-muted">3 points for the exact score, 1 for the correct result.</p>
                </Inset>

                <Inset className="flex flex-col gap-3 border-fi-opp/40 p-4" data-tour={model ? 'league-model' : undefined}>
                    <p className="text-xs font-semibold tracking-wide text-fi-opp uppercase">FIFA-IQ model</p>
                    {model ? (
                        <>
                            <p className="font-display text-xl font-semibold text-fi-strong">
                                {pickLabel(model.pick, match)}{' '}
                                <span className="text-fi-muted">
                                    {model.score.home}–{model.score.away}
                                </span>
                            </p>
                            <p className="text-xs text-fi-muted">
                                {(([h, d, a]) => `Home ${h}% · Draw ${d}% · Away ${a}%`)(
                                    splitPercents(model.probabilities.home, model.probabilities.draw, model.probabilities.away),
                                )}
                            </p>
                            <p className="text-sm leading-relaxed text-fi-text">{model.explanation}</p>
                        </>
                    ) : (
                        <p className="text-sm text-fi-muted">The model hasn&apos;t picked this match yet.</p>
                    )}
                </Inset>
            </div>
        </Card>
    )
}

export default PickCard
