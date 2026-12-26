import React, { useState } from 'react'
import { MessagesSquare, Shield } from 'lucide-react'

/** The club's crest, on white in dark mode as some are black. General, and a club without a crest, get an icon. Decorative: the name is next to it. */
const RoomLogo = ({ club, general, className = 'size-10' }) => {
    const [failed, setFailed] = useState(null)
    const crest = club?.logo_url && failed !== club.logo_url ? club.logo_url : null
    const Icon = general ? MessagesSquare : Shield
    return (
        <span
            aria-hidden="true"
            className={`${className} grid shrink-0 place-items-center overflow-hidden rounded-xl border border-fi-border p-1.5 ${
                crest ? 'bg-fi-surface dark:bg-white' : 'bg-fi-accent/15 text-fi-accent-light'
            }`}
        >
            {crest ? <img src={crest} alt="" onError={() => setFailed(crest)} className="size-full object-contain" /> : <Icon className="size-5" />}
        </span>
    )
}

export default RoomLogo
