import React from 'react'
import { PlayerAvatar } from '../football/ui'

const BUTTON = 'cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fi-accent-light'

/** Someone's name as a button that opens their fan card. It looks as the plain name does; `children` can be more than the name. */
export const FanName = ({ onOpen, className = '', children }) => (
    <button
        type="button"
        aria-haspopup="dialog"
        onClick={onOpen}
        // `after`: a finger gets more room than the line of text, without moving anything.
        className={`${BUTTON} relative rounded-sm text-left hover:underline after:absolute after:-inset-x-1 after:-inset-y-1.5 ${className}`}
    >
        {children}
    </button>
)

/** Their photo, which does the same. The keyboard skips it: the name is right next to it. */
export const FanPhoto = ({ onOpen, name, photoUrl, size }) => (
    <button type="button" aria-haspopup="dialog" aria-label={`${name}’s fan card`} tabIndex={-1} onClick={onOpen} className={`${BUTTON} block shrink-0 self-start rounded-full`}>
        <PlayerAvatar name={name} photoUrl={photoUrl} size={size} />
    </button>
)
