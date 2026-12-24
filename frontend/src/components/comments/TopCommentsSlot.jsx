import React from 'react'

/**
 * Where the page shows "Top fan comments". CommentsSection fills it, so the strip and the full
 * list share their data. Takes no space while empty; what then appears fades and slides open.
 */
const TopCommentsSlot = () => (
    <div
        id="top-comments"
        className="grid grid-rows-[minmax(0,1fr)] items-start overflow-clip transition-[grid-template-rows,margin,opacity] duration-300 empty:hidden motion-reduce:transition-none starting:-mb-6 starting:grid-rows-[minmax(0,0fr)] starting:opacity-0"
    />
)

export default TopCommentsSlot
