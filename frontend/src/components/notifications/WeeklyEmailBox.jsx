import React, { useLayoutEffect, useRef, useState } from 'react'
import { CLUB_OVERRIDES, mix } from '../../utils/clubTheme'
import { textLang } from '../../utils/comments'
import { clubName, possessive } from '../../utils/weeklyEmail'
import { Button } from '../football/ui'

const OURS = ['#3B47C2', '#1B2A57'] // for a club whose colours we don't have here
const STRIPES = 10

/** The top of an email, in the club's colours. `rows`: [[name, value]], only real ones. */
const Example = ({ club, rows }) => {
    const [first, second] = CLUB_OVERRIDES[club.id]?.colours ?? OURS
    return (
        <div aria-hidden="true" className="flex h-[166px] shrink-0 items-end justify-center" style={{ background: `linear-gradient(135deg, ${mix(first, '#000000', 0.45)}, ${mix(second, '#000000', 0.45)})` }}>
            <div className="h-[140px] w-[250px] max-w-[80%] overflow-hidden rounded-t-xl bg-white text-left text-[#2B3145] shadow-xl">
                <div className="flex h-1.5">
                    {Array.from({ length: STRIPES }, (_, i) => (
                        <span key={i} className="flex-1" style={{ background: i % 2 ? second : first }} />
                    ))}
                </div>
                <div className="px-4 pt-3.5">
                    <p className="truncate pb-3 text-base font-bold text-[#0E1222]">{possessive(clubName(club))} week</p>
                    {(rows.length ? rows : [['Results', ''], ['What comes next', '']]).map(([name, value]) => (
                        <p key={name + value} className="flex justify-between gap-3 border-t border-[#DDE1EA] py-2.5 text-sm">
                            <span className="min-w-0 truncate">{name}</span>
                            <span className="shrink-0 font-bold text-[#0E1222]">{value}</span>
                        </p>
                    ))}
                </div>
            </div>
        </div>
    )
}

/**
 * The question of AskWeeklyEmail.jsx. The browser's own modal dialog, as with the other boxes: Escape closes it, which counts as "No, thanks",
 * and the page behind is inert. `onAccept` returns a promise; if it fails, the box stays open and says so.
 */
const WeeklyEmailBox = ({ club, email, rows, onAccept, onRefuse }) => {
    const dialog = useRef(null)
    const heading = useRef(null)
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState('')
    const name = clubName(club)

    useLayoutEffect(() => {
        const box = dialog.current
        if (!box.open) box.showModal()
        heading.current.focus() // not a button: a key pressed at this moment must not answer
        const overflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        return () => {
            document.body.style.overflow = overflow
            box.close() // the focus goes back to where it was
        }
    }, [])

    const accept = async () => {
        setSaving(true)
        setError('')
        try {
            await onAccept()
        } catch {
            setError('Couldn’t save. Please try again.')
            setSaving(false)
        }
    }

    return (
        <dialog
            ref={dialog}
            role="dialog" // the page tours look for this attribute
            aria-labelledby="weekly-title"
            aria-describedby="weekly-text"
            onCancel={(e) => {
                e.preventDefault()
                if (!saving) onRefuse()
            }}
            onKeyDown={(e) => e.key === 'Escape' && e.stopPropagation()} // closes only this, not what is open behind it
            className="m-auto w-[calc(100vw-2rem)] max-w-[440px] overflow-hidden rounded-3xl border border-fi-border bg-fi-surface p-0 font-body text-fi-text shadow-2xl backdrop:bg-[#0E1222]/45 backdrop:backdrop-blur-[6px] dark:backdrop:bg-black/65"
        >
            <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
                <div className="min-h-0 overflow-y-auto">
                    <Example club={club} rows={rows} />
                    <div className="px-6 pt-6 pb-1">
                        <h2 id="weekly-title" ref={heading} tabIndex={-1} className="font-display text-2xl leading-tight font-bold wrap-break-word text-fi-strong outline-none">
                            Get <span lang={textLang(name)}>{possessive(name)}</span> week by email?
                        </h2>
                        <p id="weekly-text" className="mt-2 text-base leading-relaxed">
                            Every Monday morning: results, the table, what comes next and your points against the AI. Nothing else, and you can stop with one tap.
                        </p>
                    </div>
                </div>
                <div className="flex shrink-0 flex-col px-6 pt-4 pb-5 text-center">
                    {error && (
                        <p role="alert" className="mb-3 text-sm text-fi-loss">
                            {error}
                        </p>
                    )}
                    <Button variant="primary" onClick={accept} disabled={saving} className="min-h-12! text-[15px]!">
                        {saving ? 'Saving…' : 'Yes, email me'}
                    </Button>
                    <button type="button" onClick={onRefuse} disabled={saving} className="mt-1 min-h-12 rounded-xl text-[15px] font-semibold text-fi-link hover:text-fi-accent-light">
                        No, thanks
                    </button>
                    <p className="mt-2 text-[13px] wrap-anywhere text-fi-muted">It goes to {email}</p>
                </div>
            </div>
        </dialog>
    )
}

export default WeeklyEmailBox
