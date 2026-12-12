import React from 'react'
import { Link } from 'react-router-dom'
import { Info } from 'lucide-react'

/** Where predictions for club matches live (fixtures list and club scorecards). */
const ClubPredictionNote = ({ className = '' }) => (
    <p className={`flex items-start gap-2 text-xs leading-relaxed text-fi-muted ${className}`}>
        <Info className="mt-0.5 size-3.5 shrink-0 text-fi-accent" aria-hidden="true" />
        <span>
            <Link to="/predict" className="font-semibold text-fi-accent-light hover:underline">
                Match predictions
            </Link>{' '}
            cover international matches. In the{' '}
            <Link to="/league" className="font-semibold text-fi-accent-light hover:underline">
                Fan vs AI League
            </Link>
            , the model picks club matches with a simpler club Elo rating.
        </span>
    </p>
)

export default ClubPredictionNote
