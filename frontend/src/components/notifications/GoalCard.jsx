import React from 'react'
import { CrestBadge } from '../football/ui'
// eslint-disable-next-line import/no-unresolved -- Vite's own suffix: the file's text
import picture from './goal-card.svg?raw'

export const Crest = ({ team }) => {
    const [failed, setFailed] = React.useState(!team.crest)
    return failed ? <CrestBadge team={{ name: team.name }} /> : <img src={team.crest} alt="" onError={() => setFailed(true)} className="size-11 object-contain" />
}

/** The whole card opens the match, as with other toasts. */
export const OpenMatch = ({ onClick }) => (
    <button
        type="button"
        onClick={onClick}
        className="shrink-0 rounded-md font-semibold text-fi-link after:absolute after:inset-0 after:content-[''] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fi-accent"
    >
        Open match
    </button>
)

/**
 * A goal, instead of an ordinary toast (../ToastContext.jsx has its place, time and close button). `data` is that of its notification:
 * { home, away: { name, crest }, score, scored: "home" | "away" | "both", scorer, competition }. `scorer`, "Raphinha 31’", is only there if it is known.
 */
const GoalCard = ({ data, onOpen }) => {
    const { home, away, score, scored, scorer, competition } = data
    const who = scored === 'both' ? 'Both teams' : data[scored]?.name
    const tone = (side) => (scored === side || scored === 'both' ? 'text-fi-strong' : 'text-fi-muted')
    const team = (side) => (
        <span className="flex min-w-0 flex-col items-center gap-1.5 text-center">
            <Crest team={data[side]} />
            <span className={`line-clamp-2 w-full text-[13px] leading-tight sm:text-sm wrap-break-word hyphens-auto ${tone(side)} ${tone(side) === 'text-fi-strong' ? 'font-semibold' : ''}`}>{data[side].name}</span>
        </span>
    )
    return (
        <>
            <p className="sr-only">
                Goal. {home.name} {score[0]}, {away.name} {score[1]}. {who} scored.{scorer && ` ${scorer}.`}
            </p>
            <div className="fi-goal block" aria-hidden="true" dangerouslySetInnerHTML={{ __html: picture }} />
            <div className="px-4 pt-3.5 pb-3 font-body">
                <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1 sm:gap-2" aria-hidden="true">
                    {team('home')}
                    <span className="font-display text-4xl font-bold whitespace-nowrap text-fi-muted tabular-nums">
                        <span className={tone('home')}>{score[0]}</span>–<span className={tone('away')}>{score[1]}</span>
                    </span>
                    {team('away')}
                </div>
                <div className="mt-3 flex items-center justify-between gap-3 border-t border-fi-border pt-2.5 text-[13px]">
                    <span className="min-w-0 wrap-break-word text-fi-muted" aria-hidden="true">
                        {scorer ? `${scorer} · ${competition}` : `${competition} · ${who} scored`}
                    </span>
                    {onOpen && <OpenMatch onClick={onOpen} />}
                </div>
            </div>
        </>
    )
}

export default GoalCard
