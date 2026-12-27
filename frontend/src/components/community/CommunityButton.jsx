import React, { useEffect, useRef, useState } from 'react'
import { MessagesSquare } from 'lucide-react'
import { Link } from 'react-router-dom'
import { isClearSpot } from '../../utils/clearSpot'
import { FIELDS } from '../../utils/tour'

const LOOK_MS = 500 // pages also change without scrolling
const STILL_MS = 200

/**
 * The small floating button that opens Community. It covers nothing: it is only there while the page is still, its corner is free, and
 * nobody is typing. The shell leaves room for it at the end of each page. The menu leads to Community too.
 */
const CommunityButton = () => {
    const link = useRef(null)
    const [shown, setShown] = useState(false)

    useEffect(() => {
        let still = null
        const look = () => {
            const focused = document.activeElement
            setShown(focused === link.current || (!focused?.matches(FIELDS) && isClearSpot(link.current)))
        }
        const moving = () => {
            if (document.activeElement !== link.current) setShown(false)
            clearTimeout(still)
            still = setTimeout(() => {
                still = null
                look()
            }, STILL_MS)
        }
        moving()
        const timer = setInterval(() => still === null && look(), LOOK_MS)
        window.addEventListener('scroll', moving, { passive: true })
        window.addEventListener('resize', moving)
        document.addEventListener('focusin', look)
        return () => {
            clearTimeout(still)
            clearInterval(timer)
            window.removeEventListener('scroll', moving)
            window.removeEventListener('resize', moving)
            document.removeEventListener('focusin', look)
        }
    }, [])

    return (
        <Link
            ref={link}
            to="/community"
            aria-label="Open Community"
            title="Community"
            className={`fixed right-[calc(1rem+env(safe-area-inset-right))] bottom-[calc(1rem+env(safe-area-inset-bottom))] z-30 grid size-12 place-items-center rounded-full bg-fi-accent text-fi-on-accent shadow-lg transition-opacity duration-200 hover:bg-fi-accent-hover motion-reduce:transition-none ${
                shown ? 'opacity-100' : 'invisible opacity-0'
            }`}
        >
            <MessagesSquare className="size-5" aria-hidden="true" />
        </Link>
    )
}

export default CommunityButton
