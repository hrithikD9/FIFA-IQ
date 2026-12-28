import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AtSign, Clock, Goal, LoaderCircle } from 'lucide-react'
import { textLang } from '../../utils/comments'
import { isPhone } from '../../utils/push'
import { Button } from '../football/ui'
// eslint-disable-next-line import/no-unresolved -- Vite's own suffix: the file's text
import picture from './goal-card.svg?raw'

// The goal card's drawing, only the goal: without its word, and with room for the example below the ball.
const PITCH = picture.replace(/viewBox="[^"]*"/, 'viewBox="301 22 826 450"').replace(/<text.*<\/text>/, '')
const CLOSE_AFTER_MS = 8000 // some browsers only show a small icon instead of their question, and turning on can take half a minute

/** "a Barça goal", "an Arsenal goal", "an RB Leipzig goal". */
const article = (name) => {
    const [first] = name.split(' ')
    const vowel = /^[A-Z]{2,}$/.test(first) ? /^[AEFHILMNORSX]/ : /^(?!uni|eu)[aeiouáéíóöø]/i
    return vowel.test(first) ? 'an' : 'a'
}

/** An example of a goal, as the system would show it. Made up, so the opponent is nobody. */
const Example = ({ club }) => {
    const team = club ? club.short_name || club.name : 'Your team'
    const league = club?.league === 'Primera Division' ? 'La Liga' : club?.league // football-data's name for it
    return (
        <div className="fi-goal relative h-[clamp(120px,26dvh,200px)] shrink-0 bg-[#102A1C]" aria-hidden="true">
            <div className="h-full [&_svg]:h-full" dangerouslySetInnerHTML={{ __html: PITCH }} />
            <div className="absolute inset-x-5 bottom-4 flex items-center gap-3 rounded-2xl bg-[#1E212B] px-3.5 py-2.5 text-white shadow-xl max-[360px]:inset-x-3 max-[360px]:gap-2 max-[360px]:px-2.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#A9B4FF] font-display text-xs font-bold text-[#11152A]">IQ</span>
                <span className="min-w-0 text-left">
                    <span className="block truncate text-sm font-semibold max-[360px]:text-[13px]">⚽ GOAL! {team} 2–1 Visitors</span>
                    <span className="block truncate text-[13px] text-[#B4B9C8]">{[`${team} scored`, league].filter(Boolean).join(' · ')}</span>
                </span>
            </div>
        </div>
    )
}

/**
 * The box of AskNotifications.jsx. `step`: 'ask'; 'browser' while the browser's own question is open, with a hint behind it; 'working' while the
 * device is being turned on. The browser's own modal dialog, as with the other boxes: Escape closes it, and the page behind is inert.
 */
const AskBox = ({ step, club, community, onAccept, onClose }) => {
    const dialog = useRef(null)
    const heading = useRef(null)
    const [slow, setSlow] = useState(false)
    const name = club && (club.short_name || club.name)
    const asking = step === 'ask'

    useLayoutEffect(() => {
        const box = dialog.current
        if (!box.open) box.showModal()
        const overflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        return () => {
            document.body.style.overflow = overflow
            box.close() // the focus goes back to where it was
        }
    }, [])

    useEffect(() => {
        heading.current.focus() // not a button: a key pressed at this moment must not answer
    }, [step])

    useEffect(() => {
        if (asking) return undefined
        const timer = setTimeout(() => setSlow(true), CLOSE_AFTER_MS)
        return () => clearTimeout(timer)
    }, [asking])

    const close = () => dialog.current.close()
    const lines = [
        { icon: Goal, text: name ? 'Goals and results of your club' : 'Goals and results of teams you follow' },
        { icon: Clock, text: 'Reminders before kick-off' },
        community && { icon: AtSign, text: 'When someone mentions you' },
    ].filter(Boolean)

    return (
        <dialog
            ref={dialog}
            role="dialog" // the page tours look for this attribute
            aria-labelledby="ask-title"
            aria-describedby="ask-text"
            onClose={onClose}
            onKeyDown={(e) => e.key === 'Escape' && e.stopPropagation()} // closes only this, not what is open behind it
            className={`mx-auto w-[calc(100vw-2rem)] max-w-[440px] overflow-hidden p-0 font-body backdrop:backdrop-blur-[6px] ${
                asking
                    ? 'my-auto rounded-3xl border border-fi-border bg-fi-surface text-fi-text shadow-2xl backdrop:bg-[#0E1222]/45 dark:backdrop:bg-black/65'
                    : 'mt-[28dvh] mb-auto bg-transparent text-white backdrop:bg-[#0B0D14]/80'
            }`}
        >
            {asking ? (
                <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
                    <div className="min-h-0 overflow-y-auto">
                        <Example club={club} />
                        <div className="px-6 pt-6 pb-1">
                            <h2 id="ask-title" ref={heading} tabIndex={-1} className="font-display text-2xl leading-tight font-bold wrap-break-word text-fi-strong outline-none">
                                Never miss a{name ? <>{article(name).slice(1)} <span lang={textLang(name)}>{name}</span></> : ''} goal
                            </h2>
                            <p id="ask-text" className="mt-2 text-base leading-relaxed text-fi-muted">
                                Get it on this {isPhone() ? 'phone' : 'device'}, even when FIFA-IQ is closed.
                            </p>
                            <ul className="mt-4 flex flex-col gap-2">
                                {lines.map((line) => (
                                    <li key={line.text} className="flex items-center gap-3 text-[15px]">
                                        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-fi-nav text-fi-accent-light">
                                            <line.icon className="size-[18px]" aria-hidden="true" />
                                        </span>
                                        {line.text}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    </div>
                    <div className="flex shrink-0 flex-col px-6 pt-4 pb-5 text-center">
                        <Button variant="primary" onClick={onAccept} className="min-h-12! text-[15px]!">
                            Turn on notifications
                        </Button>
                        <button type="button" onClick={close} className="mt-1 min-h-12 rounded-xl text-[15px] font-semibold text-fi-link hover:text-fi-accent-light">
                            Not now
                        </button>
                        <p className="mt-2 text-[13px] text-fi-muted">You can change this any time.</p>
                    </div>
                </div>
            ) : (
                <div className="flex flex-col items-center gap-2 px-4 py-2 text-center">
                    {step === 'working' && <LoaderCircle className="mb-2 size-8 motion-safe:animate-spin" aria-hidden="true" />}
                    <h2 id="ask-title" ref={heading} tabIndex={-1} aria-describedby="ask-text" className="font-display text-2xl font-bold outline-none">
                        {step === 'browser' ? 'One more tap' : 'Turning on…'}
                    </h2>
                    <p id="ask-text" className="text-base leading-relaxed">
                        {step === 'browser' ? 'Your browser asks too. Choose “Allow”.' : 'This can take a moment.'}
                    </p>
                    {slow && (
                        <button type="button" onClick={close} className="mt-4 min-h-11 rounded-xl px-5 text-sm font-semibold underline underline-offset-4">
                            Close
                        </button>
                    )}
                </div>
            )}
        </dialog>
    )
}

export default AskBox
