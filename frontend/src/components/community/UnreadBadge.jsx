import React from 'react'
import { shownCount, spokenCount } from '../../utils/unread'

/** How many messages someone hasn't read, or nothing. */
const UnreadBadge = ({ count, className = '' }) =>
    count > 0 && (
        <span className={`grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-fi-strong px-1.5 text-[11px] leading-none font-bold text-fi-bg tabular-nums ${className}`}>
            <span aria-hidden="true">{shownCount(count)}</span>
            <span className="sr-only">{spokenCount(count)}</span>
        </span>
    )

export default UnreadBadge
