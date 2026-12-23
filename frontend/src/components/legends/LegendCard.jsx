import React from 'react'
import { Link } from 'react-router-dom'
import { NOT_AVAILABLE, careerSpan } from '../../utils/legends'
import { LegendFlag, LegendPortrait, PhotoCredit } from './LegendParts'

/**
 * One Hall of Fame card: portrait (or initials), name, flag and nation, position and career
 * span. Flag and span are always shown, so legends with the same name (two Luis Suárez) differ.
 */
const LegendCard = ({ legend }) => {
    const span = careerSpan(legend.career)
    return (
        <li className="min-w-0">
            <Link
                to={`/legends/${legend.id}`}
                className="group flex h-full flex-col overflow-hidden rounded-2xl border border-fi-border bg-fi-surface transition-colors hover:border-fi-accent/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fi-accent"
            >
                <LegendPortrait name={legend.name} portrait={legend.portrait} className="aspect-[4/5] w-full" />
                <div className="flex flex-1 flex-col gap-1.5 p-3.5" data-tour="legends-card">
                    <h3 className="font-display text-base font-semibold leading-tight text-fi-strong group-hover:text-fi-accent-light">
                        {legend.name}
                    </h3>
                    <p className="flex min-w-0 items-center gap-1.5 text-[13px] text-fi-text">
                        <LegendFlag nation={legend.nation} code={legend.nation_code} />
                        <span className="truncate">{legend.nation ?? NOT_AVAILABLE}</span>
                    </p>
                    <p className="flex flex-wrap items-center gap-x-2 text-xs text-fi-muted">
                        <span>{legend.position_group ?? NOT_AVAILABLE}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums" aria-label={`Career ${span ?? NOT_AVAILABLE}`}>
                            {span ?? NOT_AVAILABLE}
                        </span>
                    </p>
                    {legend.portrait && <PhotoCredit media={legend.portrait} linked={false} className="mt-auto pt-1" />}
                </div>
            </Link>
        </li>
    )
}

export default LegendCard
