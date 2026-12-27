import React from 'react'
import { roomLook } from './roomLook'

/** The stripes in a room's colours, which its parent wears (roomLook). For a match one half in each club's own. Decorative. `className`: its height, and without a match how wide its stripes are. */
const Band = ({ match, className }) => {
    const stripes = 'bg-(image:--room-light-band) dark:bg-(image:--room-dark-band)'
    if (!match) return <div className={`${className} shrink-0 ${stripes}`} aria-hidden="true" />
    return (
        <div className={`${className} flex shrink-0`} aria-hidden="true">
            {[match.home, match.away].map((club) => (
                <div key={club.id} {...roomLook(club)} className={`flex-1 [background-size:96px_100%] ${stripes}`} />
            ))}
        </div>
    )
}

export default Band
