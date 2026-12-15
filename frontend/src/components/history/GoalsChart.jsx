import React, { useState } from 'react'
import { Nation } from '../football/ui'

/**
 * Goals per match at each World Cup (single series, so no legend: the title
 * names it). The overall average is drawn as a recessive dashed line, and the
 * highest-scoring tournament is labelled directly.
 */
const GoalsChart = ({ tournaments, average }) => {
    const [hover, setHover] = useState(null)
    const top = Math.ceil(Math.max(...tournaments.map((t) => t.goals_per_match)))
    const peak = tournaments.reduce((a, b) => (b.goals_per_match > a.goals_per_match ? b : a))
    const y = (v) => `${(v / top) * 100}%`

    return (
        <div className="flex flex-col gap-2">
            <div className="relative h-56 pl-8">
                {[top, 0].map((v) => (
                    <div
                        key={v}
                        className={`pointer-events-none absolute inset-x-0 flex items-center gap-2 ${v ? 'top-0 -translate-y-1/2' : 'bottom-0 translate-y-1/2'}`}
                        aria-hidden="true"
                    >
                        <span className="w-6 text-right text-[11px] tabular-nums text-fi-muted">{v}</span>
                        <span className={`h-px flex-1 ${v ? 'border-t border-dashed border-fi-border' : 'bg-fi-border'}`} />
                    </div>
                ))}
                <div
                    className="pointer-events-none absolute right-0 left-8 border-t border-dashed border-fi-muted/50"
                    style={{ bottom: y(average) }}
                    aria-hidden="true"
                >
                    <span className="absolute right-0 -translate-y-full pb-0.5 text-[11px] text-fi-muted">
                        Average {average.toFixed(2)}
                    </span>
                </div>

                <div className="absolute inset-y-0 right-0 left-8 flex items-end gap-0.5" onMouseLeave={() => setHover(null)}>
                    {tournaments.map((t, i) => (
                        <button
                            key={t.year}
                            type="button"
                            onMouseEnter={() => setHover(i)}
                            onFocus={() => setHover(i)}
                            onBlur={() => setHover(null)}
                            aria-label={`${t.year}: ${t.goals_per_match} goals per match`}
                            className="relative flex h-full flex-1 items-end justify-center focus:outline-none"
                        >
                            <span
                                className={`w-full max-w-6 rounded-t-[4px] transition-colors ${hover === i ? 'bg-fi-accent-light' : 'bg-fi-accent'}`}
                                style={{ height: y(t.goals_per_match) }}
                            />
                            {t === peak && hover !== i && (
                                <span
                                    className="pointer-events-none absolute -translate-y-full pb-1 text-[11px] font-semibold whitespace-nowrap text-fi-text"
                                    style={{ bottom: y(t.goals_per_match) }}
                                >
                                    {t.goals_per_match}
                                </span>
                            )}
                            {hover === i && (
                                <span
                                    role="tooltip"
                                    className={`pointer-events-none absolute z-10 -translate-y-full rounded-lg border border-fi-border bg-fi-inset px-3 py-2 text-left text-xs whitespace-nowrap shadow-lg ${
                                        i > tournaments.length - 5 ? 'right-0' : i < 4 ? 'left-0' : 'left-1/2 -translate-x-1/2'
                                    }`}
                                    style={{ bottom: `calc(${y(t.goals_per_match)} + 8px)` }}
                                >
                                    <span className="block font-semibold text-fi-strong">
                                        {t.year} · {t.hosts.join(', ')}
                                    </span>
                                    <span className="block text-fi-muted">
                                        {t.goals_per_match} goals per match ({t.goals} in {t.matches})
                                    </span>
                                    {t.champion && (
                                        <span className="flex items-center gap-1.5 text-fi-muted">
                                            Champion: <Nation name={t.champion} className="text-fi-text" />
                                        </span>
                                    )}
                                </span>
                            )}
                        </button>
                    ))}
                </div>
            </div>
            <div className="flex gap-0.5 pl-8 text-[11px] text-fi-muted" aria-hidden="true">
                {tournaments.map((t, i) => (
                    <span key={t.year} className="flex-1 text-center">
                        {i % 4 === 0 || i === tournaments.length - 1 ? t.year : ''}
                    </span>
                ))}
            </div>
            <div className="sr-only">
                <table>
                    <caption>Goals per match at each World Cup</caption>
                    <thead>
                        <tr>
                            <th>Year</th>
                            <th>Goals per match</th>
                            <th>Matches</th>
                        </tr>
                    </thead>
                    <tbody>
                        {tournaments.map((t) => (
                            <tr key={t.year}>
                                <td>{t.year}</td>
                                <td>{t.goals_per_match}</td>
                                <td>{t.matches}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    )
}

export default GoalsChart
