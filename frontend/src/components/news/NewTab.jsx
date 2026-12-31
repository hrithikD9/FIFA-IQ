import React from 'react'

/** A headline's link: always to the site that wrote it, in a new tab. */
const NewTab = ({ to, className, children }) => (
    <a href={to} target="_blank" rel="noopener noreferrer" className={className}>
        {children}
        <span className="sr-only"> (opens in a new tab)</span>
    </a>
)

export default NewTab
