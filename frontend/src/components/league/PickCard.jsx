import React, { useRef, useState } from 'react'
import { Check, Clock, Lock, Minus, Plus } from 'lucide-react'
import { Button, Card, CrestBadge, Pill } from '../football/ui'
import { formatKickoff, formatMatchDate, splitPercents } from '../../utils/football'
import FitName from './FitName'
import IqMark from './IqMark'
import { pickLabel, scoreText, teamName } from './labels'

const MOST = 20
const SIDES = ['home', 'draw', 'away']
const outcomeOf = (home, away) => (home > away ? 'home' : home < away ? 'away' : 'draw')
const NO_SCORE = { home: '', away: '' }
const goals = (value) => Math.max(0, Math.min(MOST, Math.trunc(Number(value)) || 0))

const StepButton = ({ label, icon, end, locked, onClick, ref }) => {
    const Icon = icon
    return (
        <button
            ref={ref}
            type="button"
            aria-label={label}
            disabled={locked}
            aria-disabled={end || undefined} // not `disabled` at 0 and 20: that would take the keyboard's place on the page away
            onClick={() => end || onClick()}
            className={`grid size-11 shrink-0 place-items-center rounded-xl border border-fi-muted/50 text-fi-strong enabled:hover:border-fi-accent disabled:opacity-50 sm:size-10 ${end ? 'opacity-40' : ''}`}
        >
            <Icon className="size-4" aria-hidden="true" />
        </button>
    )
}

/** One team: crest, name and goals, each level with the other team's. On phones the buttons are above and below the number. */
const Goals = ({ team, value, locked, onStep, onType, onLeave, moreRef }) => {
    const name = teamName(team)
    return (
        <div className="row-span-3 grid min-w-0 grid-rows-subgrid justify-items-center">
            <CrestBadge team={team} size="lg" />
            <p className="text-center text-[15px] leading-tight font-semibold wrap-anywhere text-fi-strong">{name}</p>
            <div className="flex flex-col-reverse items-center gap-2 sm:flex-row">
                <StepButton label={`${name}: one goal less`} icon={Minus} end={value === '0'} locked={locked} onClick={() => onStep(-1)} />
                <input
                    type="number"
                    min="0"
                    max={MOST}
                    inputMode="numeric"
                    aria-label={`${name} goals`}
                    value={value}
                    placeholder="–"
                    disabled={locked}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => onType(e.target.value)}
                    onBlur={onLeave}
                    className="size-16 [appearance:textfield] rounded-2xl border border-fi-muted/50 bg-fi-inset text-center font-display text-3xl! font-bold text-fi-strong placeholder:text-fi-muted focus:border-fi-accent focus:outline-none disabled:opacity-50 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
                <StepButton ref={moreRef} label={`${name}: one goal more`} icon={Plus} end={value === String(MOST)} locked={locked} onClick={() => onStep(1)} />
            </div>
        </div>
    )
}

/** A result to choose, with the model's chance for it. */
const Choice = ({ side, match, group, checked, locked, chance, models, onChoose }) => {
    const team = side === 'home' ? match.home_team : side === 'away' ? match.away_team : null
    return (
        <label
            className={`flex min-w-0 flex-col gap-2 rounded-xl border-2 p-2 text-xs has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-fi-accent-light sm:p-3.5 sm:text-sm ${
                checked ? 'border-fi-accent bg-fi-nav' : 'border-fi-border bg-fi-inset'
            } ${locked ? 'opacity-60' : `cursor-pointer ${checked ? '' : 'hover:border-fi-accent/50'}`}`}
        >
            <input type="radio" name={group} value={side} checked={checked} disabled={locked} onChange={() => onChoose(side)} className="sr-only" />
            <span className="sr-only">
                {pickLabel(side, match)}
                {chance != null && `, the model’s chance ${chance}%`}
                {models && ', the model’s pick'}
            </span>
            <span className="font-semibold text-fi-strong">
                {team ? <FitName team={team} after={<span className="max-sm:hidden"> win</span>} /> : <span aria-hidden="true" className="flex h-6 items-center">Draw</span>}
            </span>
            {chance != null && (
                <span aria-hidden="true" className="block h-1.5 overflow-hidden rounded-full bg-fi-strong/10">
                    <span data-bar className={`block h-full rounded-full ${models ? 'bg-fi-opp' : 'bg-fi-muted/70'}`} style={{ width: `${chance}%` }} />
                </span>
            )}
            <span aria-hidden="true" className="flex h-5 items-center gap-1 text-xs tabular-nums">
                {chance != null && <span className={models ? 'font-semibold text-fi-opp' : 'text-fi-muted'}>{chance}%</span>}
                {models && <IqMark size="xs" />}
                {checked && <Check data-chosen className="ml-auto size-3.5 shrink-0 text-fi-strong sm:size-4" />}
            </span>
        </label>
    )
}

/** One fixture: the score and result to pick, and what the model says. */
const PickCard = ({ fixture, onSave, now }) => {
    const { match, you, model } = fixture
    const [openedAt] = useState(() => Date.now())
    const locked = new Date(match.utc_date).getTime() <= (now ?? openedAt)
    const [kept, setKept] = useState({ pick: you?.pick ?? null, score: you?.score ? { home: String(you.score.home), away: String(you.score.away) } : NO_SCORE }) // what is saved
    const [pick, setPick] = useState(kept.pick)
    const [score, setScore] = useState(kept.score)
    const [said, setSaid] = useState('') // for screen readers: the buttons change a number that isn't focused
    const [state, setState] = useState({ saving: false, error: '', saved: false })
    const firstMore = useRef(null)

    const hasScore = score.home !== '' && score.away !== ''
    const differs = (other) => pick !== other.pick || score.home !== other.score.home || score.away !== other.score.away
    const unsaved = pick !== null && differs(kept)
    const change = (next) => {
        if (!differs(next)) return
        setPick(next.pick)
        setScore(next.score)
        setState((s) => ({ ...s, error: '', saved: false }))
    }
    const changeScore = (next) => change({ pick: next.home !== '' && next.away !== '' ? outcomeOf(Number(next.home), Number(next.away)) : pick, score: next })
    // An empty side counts as 0, so there is a whole score or none.
    const step = (side, by) => {
        const next = { home: String(goals(score.home)), away: String(goals(score.away)) }
        next[side] = String(goals(Number(next[side]) + by))
        changeScore(next)
        setSaid(`${teamName(match.home_team)} ${next.home}, ${teamName(match.away_team)} ${next.away}`)
    }
    const type = (side, value) => {
        const other = side === 'home' ? 'away' : 'home'
        // Emptied, perhaps to type another number: the other side stays meanwhile.
        changeScore(value === '' ? { ...score, [side]: '' } : { [side]: String(goals(value)), [other]: score[other] || '0' })
    }
    const leave = () => {
        if (!hasScore && (score.home !== '' || score.away !== '')) changeScore({ home: score.home || '0', away: score.away || '0' })
    }
    const clear = () => {
        change({ pick, score: NO_SCORE })
        setSaid('No exact score')
        firstMore.current?.focus() // this button goes away
    }
    const choosePick = (value) => {
        change({ pick: value, score: hasScore && outcomeOf(Number(score.home), Number(score.away)) !== value ? NO_SCORE : score })
    }
    const save = async () => {
        setState({ saving: true, error: '', saved: false })
        try {
            await onSave({ matchId: match.id, pick, homeGoals: hasScore ? Number(score.home) : null, awayGoals: hasScore ? Number(score.away) : null })
            setKept({ pick, score: hasScore ? score : NO_SCORE }) // what was sent: it can have been changed again since
            setState({ saving: false, error: '', saved: true })
        } catch (err) {
            setState({ saving: false, error: err.message || 'Could not save your pick.', saved: false })
        }
    }

    const chances = model && splitPercents(model.probabilities.home, model.probabilities.draw, model.probabilities.away)
    const side = (name) => ({
        team: match[`${name}_team`],
        value: score[name],
        locked,
        onStep: (by) => step(name, by),
        onType: (value) => type(name, value),
        onLeave: leave,
    })

    return (
        <Card className="flex flex-col gap-5 p-4 sm:p-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm text-fi-muted">
                    <span className="font-semibold text-fi-strong">{match.competition?.name}</span> · {formatMatchDate(match.utc_date)}, {formatKickoff(match.utc_date)}
                </h3>
                {locked ? (
                    <Pill tone="loss">
                        <Lock className="size-3.5" aria-hidden="true" /> Picks locked
                    </Pill>
                ) : (
                    <Pill tone="neutral">
                        <Clock className="size-3.5" aria-hidden="true" /> Locks at kick-off
                    </Pill>
                )}
            </div>

            <div role="group" aria-label="Exact score (optional)" className="flex flex-col items-center gap-2">
                <div className="grid w-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] grid-rows-[repeat(3,auto)] gap-y-3">
                    <Goals {...side('home')} moreRef={firstMore} />
                    <span aria-hidden="true" className="col-start-2 row-start-3 self-center font-display text-2xl font-bold text-fi-muted">
                        –
                    </span>
                    <Goals {...side('away')} />
                </div>
                {/* One height for both, so nothing moves. */}
                <p className="flex h-8 items-center text-[13px] text-fi-muted">
                    {(score.home !== '' || score.away !== '') && !locked ? (
                        <button type="button" onClick={clear} className="px-2 font-semibold text-fi-link hover:text-fi-accent-light">
                            Clear the score
                        </button>
                    ) : (
                        'The exact score is optional'
                    )}
                </p>
                <span role="status" className="sr-only">
                    {said}
                </span>
            </div>

            <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-[13px] text-fi-muted">
                    <span id={`result-${match.id}`} className="font-semibold text-fi-strong">
                        Your result
                    </span>
                    {chances && <span>Bars: the model’s chances</span>}
                </div>
                <div role="radiogroup" aria-labelledby={`result-${match.id}`} data-tour="league-pick" className="grid grid-cols-3 gap-2 sm:gap-3">
                    {SIDES.map((s, i) => (
                        <Choice
                            key={s}
                            side={s}
                            match={match}
                            group={`pick-${match.id}`}
                            checked={pick === s}
                            locked={locked}
                            chance={chances?.[i]}
                            models={model?.pick === s}
                            onChoose={choosePick}
                        />
                    ))}
                </div>
            </div>

            <div data-tour={model ? 'league-model' : undefined} className="flex items-start gap-3 text-sm leading-relaxed text-fi-text">
                <IqMark />
                {model ? (
                    <p>
                        <strong className="font-semibold text-fi-strong">
                            The model says {model.pick === 'draw' ? 'draw' : teamName(match[`${model.pick}_team`])}, {scoreText(model.score)}.
                        </strong>{' '}
                        {model.explanation}
                    </p>
                ) : (
                    <p className="self-center text-fi-muted">The model hasn&apos;t picked this match yet.</p>
                )}
            </div>

            {/* What is said about saving has its own place at the end, so nothing moves when it comes or goes. */}
            <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
                <Button variant="primary" onClick={save} disabled={locked || !pick || state.saving} className="max-sm:w-full sm:min-w-32">
                    {state.saving ? 'Saving…' : you ? 'Update pick' : 'Save pick'}
                </Button>
                <p className="flex items-center text-[13px] text-fi-muted sm:min-h-11">3 points for the exact score, 1 for the right result</p>
                <div data-saving className="flex min-h-5 items-center text-sm max-sm:w-full sm:min-h-11 sm:min-w-28 sm:flex-1 sm:justify-end">
                    <div role="status">
                        {!state.error && unsaved && <span className="text-fi-muted">Not saved yet</span>}
                        {!unsaved && state.saved && (
                            <span className="flex items-center gap-1.5 text-fi-win">
                                <Check className="fi-tick size-4" aria-hidden="true" /> Saved
                            </span>
                        )}
                    </div>
                    {state.error && (
                        <span role="alert" className="text-fi-loss">
                            {state.error}
                        </span>
                    )}
                </div>
            </div>
        </Card>
    )
}

export default PickCard
