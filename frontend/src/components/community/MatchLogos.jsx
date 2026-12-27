import React from 'react'
import RoomLogo from './RoomLogo'

/** Both clubs of a match, side by side. Decorative: their names are next to it. */
const MatchLogos = ({ match, className = 'size-9' }) => (
    <span className="flex shrink-0 -space-x-2" aria-hidden="true">
        {[match.home, match.away].map((club) => (
            <RoomLogo key={club.id} club={club} name={club.short_name} className={className} />
        ))}
    </span>
)

export default MatchLogos
