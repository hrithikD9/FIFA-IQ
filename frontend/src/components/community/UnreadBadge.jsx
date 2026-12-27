import React from 'react'
import { shownCount, spokenCount } from '../../utils/unread'

/** How many messages someone hasn't read, in the red of the notification bell, or nothing. */
const UnreadBadge = ({ count, className = '' }) =>
    count > 0 && (
        <span className={`grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-fi-live px-1.5 text-[11px] leading-none font-bold text-white tabular-nums dark:text-[#11152A] ${className}`}>
            <span aria-hidden="true">{shownCount(count)}</span>
            <span className="sr-only">{spokenCount(count)}</span>
        </span>
    )

export default UnreadBadge
