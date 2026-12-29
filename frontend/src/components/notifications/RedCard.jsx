import React from 'react'
import { Crest, OpenMatch } from './GoalCard'
// eslint-disable-next-line import/no-unresolved -- Vite's own suffix: the file's text
import picture from './red-card.svg?raw'

/**
 * A red card, instead of an ordinary toast, as with a goal (GoalCard.jsx). `data` is that of its notification:
 * { player, minute: "67’", second_yellow, side: "home" | "away", home, away: { name, crest }, score: { home, away } }.
 */
const RedCard = ({ data, onOpen }) => {
    const { player, minute, home, away, score } = data
    const team = data[data.side]
    const what = data.second_yellow ? 'Second yellow' : 'Red card'
    return (
        <>
            <p className="sr-only">
                {what} for {player}, {team.name}, {minute}. {home.name} {score.home}, {away.name} {score.away}.
            </p>
            <div className="fi-red-card block" aria-hidden="true" dangerouslySetInnerHTML={{ __html: picture }} />
            <div className="px-4 pt-3.5 pb-3 font-body">
                <div className="flex items-center gap-3" aria-hidden="true">
                    <span className="shrink-0">
                        <Crest team={team} />
                    </span>
                    <span className="min-w-0 flex-1">
                        <span className="line-clamp-3 font-display text-lg leading-tight font-bold wrap-break-word hyphens-auto text-fi-strong">{player}</span>
                        <span className="mt-0.5 line-clamp-2 text-[13px] leading-snug wrap-break-word text-fi-strong">
                            {what} · {team.name}
                        </span>
                    </span>
                    <span className={`shrink-0 font-display font-bold whitespace-nowrap text-fi-strong tabular-nums ${minute.length > 4 ? 'text-xl' : 'text-3xl'}`}>{minute}</span>
                </div>
                <div className="mt-3 flex items-center justify-between gap-3 border-t border-fi-border pt-2.5 text-[13px]">
                    <span className="min-w-0 wrap-break-word text-fi-muted" aria-hidden="true">
                        {home.name} {score.home}–{score.away} {away.name}
                    </span>
                    {onOpen && <OpenMatch onClick={onOpen} />}
                </div>
            </div>
        </>
    )
}

export default RedCard
