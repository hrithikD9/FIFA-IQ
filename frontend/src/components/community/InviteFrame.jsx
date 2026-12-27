import React, { useEffect, useRef } from 'react'
import { textLang } from '../../utils/comments'
import { Eyebrow } from '../football/ui'

/**
 * The centred box of an invitation, to a club's room (InviteBox.jsx) or a match room (MatchInviteBox.jsx). `band`: the stripes at the
 * top, `actions`: the buttons. `onCancel`: Escape was pressed.
 */
const InviteFrame = ({ look, band, logo, eyebrow, title, text, failure, actions, onCancel, onClose, children }) => {
    const dialog = useRef(null)
    const heading = useRef(null)

    useEffect(() => {
        if (!dialog.current.open) dialog.current.showModal()
        heading.current.focus() // not a button: a key pressed at this moment must not answer
        const overflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        return () => {
            document.body.style.overflow = overflow
        }
    }, [])

    return (
        <dialog
            ref={dialog}
            role="dialog" // the page tours look for this attribute
            aria-labelledby="invite-title"
            aria-describedby="invite-text"
            onCancel={(e) => {
                e.preventDefault()
                onCancel()
            }}
            onClose={onClose}
            onKeyDown={(e) => e.key === 'Escape' && e.stopPropagation()} // closes only this, not what is open behind it
            {...look}
            className="m-auto w-[calc(100vw-2rem)] max-w-[520px] overflow-hidden rounded-2xl border border-fi-border bg-fi-surface p-0 text-fi-text shadow-2xl backdrop:bg-black/65 backdrop:backdrop-blur-[2px]"
        >
            <div className="flex max-h-[calc(100dvh-4rem)] flex-col">
                {band}
                <div className="flex min-h-0 flex-col gap-5 overflow-y-auto p-5 sm:p-8">
                    <div className="flex items-center gap-4">
                        {logo}
                        <div className="min-w-0">
                            {eyebrow && <Eyebrow className="text-fi-accent-light!">{eyebrow}</Eyebrow>}
                            <h2 id="invite-title" ref={heading} tabIndex={-1} lang={textLang(title)} className="font-display text-xl leading-snug font-bold break-words text-fi-strong outline-none sm:text-2xl">
                                {title}
                            </h2>
                        </div>
                    </div>
                    <div id="invite-text" className="text-[15px] leading-relaxed">
                        {text}
                    </div>
                    {children}
                    {failure && (
                        <p role="alert" className="text-sm text-fi-loss">
                            {failure}
                        </p>
                    )}
                    <div className="flex flex-col-reverse gap-3 sm:flex-row sm:flex-wrap sm:justify-end">{actions}</div>
                </div>
            </div>
        </dialog>
    )
}

export default InviteFrame
