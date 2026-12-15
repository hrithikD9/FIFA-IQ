import React, { useId, useState } from 'react'
import { FlaskConical, Loader2, Play, RotateCcw } from 'lucide-react'
import ProbabilitySplit from '../football/ProbabilitySplit'
import { Button, Card, Inset, Pill, Segmented } from '../football/ui'
import { whatIfPrediction } from '../../services/predictionApi'
import { MATCH_TYPES } from '../../utils/football'
import { calendarDate } from '../../utils/time'
import { ELO_SHIFT, buildOverrides, formatShift, initialScenario, scenarioPresets } from '../../utils/whatIf'

const NOT_CAUSAL = "This shows how the model's inputs drive its prediction. It is not a forecast of what would really happen."

const Field = ({ label, htmlFor, children }) => (
    <div className="flex min-w-0 flex-col gap-2">
        {htmlFor ? (
            <label htmlFor={htmlFor} className="text-[13px] font-semibold text-fi-text">
                {label}
            </label>
        ) : (
            <p className="text-[13px] font-semibold text-fi-text">{label}</p>
        )}
        {children}
    </div>
)

const EloSlider = ({ id, team, value, onChange }) => (
    <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2">
            <label htmlFor={id} className="text-[13px] font-semibold text-fi-text">
                {team} rating change <span className="font-normal text-fi-muted">(hypothetical)</span>
            </label>
            <output htmlFor={id} className="text-sm font-semibold tabular-nums text-fi-strong">
                {formatShift(value)} Elo
            </output>
        </div>
        <input
            id={id}
            type="range"
            min={ELO_SHIFT.min}
            max={ELO_SHIFT.max}
            step={ELO_SHIFT.step}
            value={value}
            onChange={(e) => onChange(Number(e.target.value))}
            aria-valuetext={`${formatShift(value)} Elo`}
            className="w-full accent-fi-accent"
        />
    </div>
)

/**
 * "What if?" for a deep-learning prediction: change venue, match type, form or a
 * hypothetical rating, then run the same model again on the server. Nothing is saved.
 * `base` = { homeTeam, awayTeam, neutral, matchType, kickoffUtc, asOf }.
 */
const WhatIfPanel = ({ base, dataFrom, dataUpTo }) => {
    const ids = useId()
    const [scenario, setScenario] = useState(() => initialScenario(base))
    const [state, setState] = useState({ running: false, result: null, error: '' })
    const overrides = buildOverrides(scenario, base)
    const changed = Object.keys(overrides).length > 0
    const set = (key) => (value) => setScenario((s) => ({ ...s, [key]: value }))
    const { homeTeam: home, awayTeam: away } = base

    const run = async () => {
        setState({ running: true, result: null, error: '' })
        try {
            const result = await whatIfPrediction({ ...base, overrides })
            setState({ running: false, result, error: '' })
        } catch (e) {
            setState({ running: false, result: null, error: e.message || 'Could not run this scenario right now.' })
        }
    }
    const reset = () => {
        setScenario(initialScenario(base))
        setState({ running: false, result: null, error: '' })
    }

    const { result } = state
    return (
        <Card role="region" aria-label="What if? Hypothetical scenario" className="flex flex-col gap-6 p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex min-w-0 items-center gap-4">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-fi-accent/10 text-fi-accent">
                        <FlaskConical className="size-5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                        <h2 className="font-display text-xl font-semibold text-fi-strong">What if?</h2>
                        <p className="text-[13px] text-fi-muted">Change the model&apos;s inputs and run the same model again.</p>
                    </div>
                </div>
                <Pill tone="draw">Hypothetical scenario</Pill>
            </div>

            <div className="flex flex-col gap-2">
                <p className="text-[13px] font-semibold text-fi-text">Quick scenarios</p>
                <div className="flex flex-wrap gap-2">
                    {scenarioPresets(base, { dataFrom, dataUpTo }).map((p) => (
                        <Button key={p.id} onClick={() => setScenario(p.scenario)} className="min-h-9 px-3">
                            {p.label}
                        </Button>
                    ))}
                </div>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <Field label="Venue">
                    <Segmented
                        label="Venue"
                        value={scenario.venue}
                        onChange={set('venue')}
                        options={[
                            { value: 'home', label: `${home} at home` },
                            { value: 'neutral', label: 'Neutral' },
                            { value: 'away', label: `${away} at home` },
                        ]}
                    />
                </Field>
                <Field label="Match type">
                    <Segmented label="Match type" value={scenario.matchType} onChange={set('matchType')} options={MATCH_TYPES} />
                </Field>
                <Field label="Form" htmlFor={`${ids}-form`}>
                    <div className="flex flex-wrap gap-2">
                        <select
                            id={`${ids}-form`}
                            value={scenario.form}
                            onChange={(e) => set('form')(e.target.value)}
                            className="min-h-11 min-w-0 flex-1 rounded-xl border border-fi-border bg-fi-inset px-3 text-sm text-fi-strong"
                        >
                            <option value="current">Current form</option>
                            <option value="date">Both sides&apos; form from a date</option>
                            <option value="home_year">{home}&apos;s form a year earlier</option>
                            <option value="away_year">{away}&apos;s form a year earlier</option>
                        </select>
                        {scenario.form === 'date' && (
                            <input
                                type="date"
                                aria-label="Form date"
                                value={scenario.formDate}
                                min={dataFrom ?? undefined}
                                max={dataUpTo ?? undefined}
                                onChange={(e) => set('formDate')(e.target.value)}
                                className="min-h-11 rounded-xl border border-fi-border bg-fi-inset px-3 text-sm text-fi-strong [color-scheme:dark]"
                            />
                        )}
                    </div>
                    {scenario.form === 'date' && dataFrom && dataUpTo && (
                        <p className="text-xs text-fi-muted">
                            Dataset: {calendarDate(dataFrom)} to {calendarDate(dataUpTo)}. Ratings and head-to-head stay as they are.
                        </p>
                    )}
                </Field>
                <div className="flex flex-col gap-4">
                    <EloSlider id={`${ids}-elo-home`} team={home} value={scenario.eloHome} onChange={set('eloHome')} />
                    <EloSlider id={`${ids}-elo-away`} team={away} value={scenario.eloAway} onChange={set('eloAway')} />
                </div>
            </div>

            <div className="flex flex-wrap gap-2">
                <Button variant="primary" onClick={run} disabled={!changed || state.running} aria-busy={state.running}>
                    {state.running ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    ) : (
                        <Play className="size-4" aria-hidden="true" />
                    )}
                    {state.running ? 'Running…' : 'Run scenario'}
                </Button>
                <Button onClick={reset} disabled={!changed && !result && !state.error}>
                    <RotateCcw className="size-4" aria-hidden="true" /> Reset
                </Button>
                {!changed && <p className="self-center text-xs text-fi-muted">Change an input to run a scenario.</p>}
            </div>

            <div aria-live="polite" className="flex flex-col gap-4">
                {state.error && (
                    <Inset className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
                        <span className="text-fi-loss">{state.error}</span>
                        <Button onClick={run} disabled={!changed}>
                            Try again
                        </Button>
                    </Inset>
                )}
                {result && (
                    <>
                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                            <Inset className="flex flex-col gap-2 p-4">
                                <p className="text-[13px] font-semibold text-fi-text">Model prediction</p>
                                <ProbabilitySplit
                                    home={result.base.home}
                                    draw={result.base.draw}
                                    away={result.base.away}
                                    homeLabel={result.home_team}
                                    awayLabel={result.away_team}
                                />
                            </Inset>
                            <div className="flex flex-col gap-2 rounded-xl border border-fi-draw/40 bg-fi-inset p-4">
                                <p className="text-[13px] font-semibold text-fi-draw">Hypothetical scenario</p>
                                <ProbabilitySplit
                                    home={result.what_if.home}
                                    draw={result.what_if.draw}
                                    away={result.what_if.away}
                                    homeLabel={result.home_team}
                                    awayLabel={result.away_team}
                                />
                            </div>
                        </div>
                        <ul aria-label="Changed inputs" className="flex flex-wrap gap-2">
                            {result.changes.map((c) => (
                                <li key={c.field}>
                                    <span className="inline-flex rounded-full bg-fi-strong/[0.06] px-2.5 py-1 text-xs font-semibold text-fi-text">
                                        {c.label}: {c.from} → {c.to}
                                    </span>
                                </li>
                            ))}
                        </ul>
                        <p className="text-sm text-fi-text">{result.explanation}</p>
                        <p className="text-xs text-fi-muted">{NOT_CAUSAL}</p>
                    </>
                )}
            </div>
        </Card>
    )
}

export default WhatIfPanel
