import React from 'react'

/** "● 12 online"; nothing while the number isn't known. */
const Online = ({ count }) =>
    count == null ? null : (
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums">
            <span className="size-2 rounded-full bg-emerald-600 dark:bg-emerald-400" aria-hidden="true" />
            {count} online
        </span>
    )

export default Online
