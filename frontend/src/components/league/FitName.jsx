import React, { useLayoutEffect, useRef, useState } from 'react'
import { teamCode } from '../../utils/football'
import { CrestBadge } from '../football/ui'
import { teamName } from './labels'

/** A team's name on one line, or its crest and short code where the name doesn't fit. Hidden from screen readers: the full name is said by what holds it. */
const FitName = ({ team, after = null }) => {
    const box = useRef(null)
    const name = useRef(null)
    const [fits, setFits] = useState(true)

    useLayoutEffect(() => {
        const measure = () => setFits(name.current.offsetWidth <= box.current.clientWidth)
        measure()
        if (typeof ResizeObserver === 'undefined') return undefined
        const watch = new ResizeObserver(measure) // the name as well: it changes when the font has loaded
        watch.observe(box.current)
        watch.observe(name.current)
        return () => watch.disconnect()
    }, [])

    return (
        <span ref={box} aria-hidden="true" className="relative flex h-6 min-w-0 items-center overflow-hidden whitespace-nowrap">
            <span ref={name} data-full className={fits ? '' : 'invisible absolute'}>
                {teamName(team)}
                {after}
            </span>
            {!fits && (
                <span data-code className="flex items-center gap-1.5">
                    <CrestBadge team={team} size="xs" />
                    {teamCode(team)}
                </span>
            )}
        </span>
    )
}

export default FitName
