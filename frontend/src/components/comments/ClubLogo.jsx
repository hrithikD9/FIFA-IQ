import React, { useState } from 'react'
import { useClub } from '../../hooks/useClub'

/**
 * The small crest of the author's favourite club: put it right after the name, in the same element,
 * and give that `has-[img]:pr-6`. The logo stands in that padding and takes no width itself, so it never
 * goes to a line of its own. Nothing if there is no club, or its crest can't be shown. In dark mode it
 * is on white, as some crests are black.
 */
const ClubLogo = ({ id }) => {
    const club = useClub(id)
    const [failed, setFailed] = useState(null)
    if (!club?.logo_url || failed === club.logo_url) return null
    return (
        <img
            src={club.logo_url}
            alt={club.name}
            title={club.name}
            onError={() => setFailed(club.logo_url)}
            className="-my-1 -mr-6 ml-1.5 inline-block size-[18px] max-w-none rounded-sm object-contain align-baseline dark:bg-white dark:p-px"
        />
    )
}

export default ClubLogo
