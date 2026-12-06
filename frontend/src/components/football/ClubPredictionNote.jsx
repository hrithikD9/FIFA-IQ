import React from 'react'
import { Link } from 'react-router-dom'
import { Info } from 'lucide-react'

/** Why club matches have no AI prediction (fixtures list and club scorecards). */
const ClubPredictionNote = ({ className = '' }) => (
    <p className={`flex items-start gap-2 text-xs leading-relaxed text-fi-muted ${className}`}>
        <Info className="mt-0.5 size-3.5 shrink-0 text-fi-accent" aria-hidden="true" />
        <span>
            <Link to="/predict" className="font-semibold text-fi-accent-light hover:underline">
                Predictions cover international matches.
            </Link>{' '}
            Club predictions need a long club results history the free data sources don&apos;t provide.
        </span>
    </p>
)

export default ClubPredictionNote
