import React, { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { textLang } from '../../utils/comments'
import { kindMeta } from '../../utils/notifications'
import LocalTime from '../admin/LocalTime'
import { Button } from '../football/ui'
import './NoticeBox.css'

/**
 * A notice about the account or an announcement, in a centred box. The browser's own modal
 * dialog: Escape closes it, the keyboard stays inside, and the page behind is inert.
 */
const NoticeBox = ({ notice: n, onClose }) => {
    const dialog = useRef(null)
    const done = useRef(null)
    const meta = kindMeta(n.kind)

    useEffect(() => {
        if (!dialog.current.open) dialog.current.showModal()
        done.current.focus()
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
            aria-labelledby="notice-title"
            aria-describedby="notice-text"
            onClose={onClose}
            onKeyDown={(e) => e.key === 'Escape' && e.stopPropagation()} // closes only this, not what is open behind it
            style={{ '--notice-glow': n.kind === 'announcement' ? '#F59E0B' : 'var(--color-fi-accent)' }}
            className="notice-box m-auto w-[calc(100vw-2rem)] max-w-md overflow-visible rounded-2xl bg-transparent p-0 text-fi-text backdrop:bg-black/65 backdrop:backdrop-blur-[2px]"
        >
            <div className="relative flex max-h-[calc(100dvh-4rem)] flex-col gap-4 rounded-2xl bg-fi-surface p-5 sm:p-6">
                <div className="flex items-center gap-3">
                    <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${meta.tone}`}>
                        <meta.icon className="size-5" aria-hidden="true" />
                    </span>
                    <span className="text-sm font-semibold text-fi-muted">{meta.label}</span>
                </div>
                <div className="flex min-h-0 flex-col gap-2 overflow-y-auto">
                    <h2 id="notice-title" lang={textLang(n.title)} className="font-display text-xl leading-snug font-bold break-words text-fi-strong">
                        {n.title}
                    </h2>
                    <div id="notice-text" className="flex flex-col gap-3">
                        {n.body && (
                            <p lang={textLang(n.body)} className="text-[15px] leading-relaxed break-words whitespace-pre-line">
                                {n.body}
                            </p>
                        )}
                        {n.data?.muted_until && (
                            <p className="text-[15px] font-semibold text-fi-strong">
                                Paused until <LocalTime iso={n.data.muted_until} />
                            </p>
                        )}
                        {n.data?.room_id && (
                            <Link to={`/community/${n.data.room_id}`} onClick={() => dialog.current.close()} className="inline-flex min-h-11 items-center self-start text-[15px] font-semibold text-fi-link hover:text-fi-accent-light">
                                Go to the room →
                            </Link>
                        )}
                        <LocalTime iso={n.created_at} className="text-xs text-fi-muted" />
                    </div>
                </div>
                <Button ref={done} variant="primary" onClick={() => dialog.current.close()} className="w-full">
                    Got it
                </Button>
            </div>
        </dialog>
    )
}

export default NoticeBox
