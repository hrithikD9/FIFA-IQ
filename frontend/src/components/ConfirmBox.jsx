import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import { DANGER_BUTTON, textLang } from '../utils/comments'
import { ConfirmContext } from './confirm-context'
import { Button } from './football/ui'
import './ConfirmBox.css'

const TWICE_MS = 400 // a second tap this soon after the first one wasn't meant for what is there now
const FOCUSABLE = 'button, a[href], input, textarea, select, [tabindex]'

const OUTDATED = {
    changed: { title: 'This has changed', text: 'It changed while this box was open. Nothing was done, please look again.' },
    gone: { title: 'This isn’t on the page any more', text: 'It was removed or has changed while this box was open. Nothing was done.' },
}

const Box = ({ question, outdated, dialog, onAnswer }) => {
    const id = useId()
    const cancel = useRef(null)
    const { title, text, action, danger } = OUTDATED[outdated] ?? question

    useEffect(() => {
        dialog.current.showModal()
        cancel.current.focus() // a key pressed at this moment must not confirm
    }, [dialog])

    return (
        <dialog
            ref={dialog}
            role="alertdialog" // the page tours look for this attribute
            aria-labelledby={`${id}-title`}
            aria-describedby={text ? `${id}-text` : undefined}
            onClose={() => onAnswer(false)}
            onClick={(e) => e.target === dialog.current && onAnswer(false)} // beside the box
            onKeyDown={(e) => {
                if (e.key === 'Escape') e.stopPropagation() // closes only this, not what is open behind it
                if (e.key === 'Enter' && e.repeat) e.preventDefault() // still held down from opening it
            }}
            className="confirm-box m-auto w-[calc(100vw-2rem)] max-w-md overflow-hidden rounded-2xl border border-fi-border bg-fi-surface p-0 text-left font-body text-fi-text shadow-2xl backdrop:bg-black/65 backdrop:backdrop-blur-[2px] motion-safe:animate-[fadeIn_0.2s_ease-out]"
        >
            <div className="flex max-h-[calc(100dvh-4rem)] flex-col gap-5 p-5 sm:p-6">
                <div aria-live="assertive" className="flex min-h-0 flex-col gap-2 overflow-y-auto">
                    <h2 id={`${id}-title`} lang={textLang(title)} className="font-display text-xl leading-snug font-bold [overflow-wrap:anywhere] text-fi-strong">
                        {title}
                    </h2>
                    {text && (
                        <p id={`${id}-text`} lang={textLang(text)} className="text-[15px] leading-relaxed [overflow-wrap:anywhere]">
                            {text}
                        </p>
                    )}
                </div>
                <div className="flex shrink-0 flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                    <Button ref={cancel} onClick={() => onAnswer(false)}>
                        {outdated ? 'Close' : 'Cancel'}
                    </Button>
                    {!outdated && (
                        <Button variant={danger ? 'secondary' : 'primary'} onClick={() => onAnswer(true)} className={danger ? DANGER_BUTTON : ''}>
                            {action}
                        </Button>
                    )}
                </div>
            </div>
        </dialog>
    )
}

/** Focuses the first of these elements that is still there, else the page. */
const focusFirst = (elements) => {
    const main = document.querySelector('main')
    const target = elements.find((el) => el.isConnected && !el.disabled && el.matches(FOCUSABLE)) ?? main
    if (target === main && main) {
        main.tabIndex = -1 // only for now: with it, a click on the page would always focus this
        main.addEventListener('blur', () => main.removeAttribute('tabindex'), { once: true })
    }
    target?.focus({ preventScroll: true })
}

/**
 * The one box that asks before something is done, in place of window.confirm. Use it through useConfirm(). The browser's own modal dialog,
 * so it is above everything else, also above another open box, toasts and the floating button. Escape, a tap beside it and the browser's
 * Back mean "Cancel". One at a time: until it is answered, asking again is a "Cancel".
 */
export const ConfirmProvider = ({ children }) => {
    const [box, setBox] = useState(null) // { question, outdated }
    const dialog = useRef(null)
    const waiting = useRef(null) // the open one: { from, href, resolve, yes }; `yes` once it was answered
    const clicked = useRef(null)
    const since = useRef(-Infinity) // when it last opened or closed

    useEffect(() => {
        // The second tap of a double tap would answer the box that the first one opened, or press what is behind the one it closed.
        // `detail` is 0 for the keyboard.
        const onClick = (e) => {
            if (e.detail && performance.now() - since.current < TWICE_MS) {
                e.preventDefault()
                e.stopPropagation()
            } else clicked.current = e.target
        }
        document.addEventListener('click', onClick, true)
        return () => document.removeEventListener('click', onClick, true)
    }, [])

    const finish = useCallback(() => {
        const { from, resolve, yes = false } = waiting.current
        waiting.current = null
        since.current = performance.now()
        setBox(null)
        focusFirst(from)
        resolve(yes)
    }, [])

    // Back takes away the entry that `open` has added to the browser's history, whether the user pressed it or `answer` did.
    useEffect(() => {
        const onBack = (e) => {
            if (!waiting.current) return
            if (window.location.href === waiting.current.href) e.stopImmediatePropagation() // still the same page: nothing for the router
            waiting.current.yes ??= false
            dialog.current.close()
            finish()
        }
        window.addEventListener('popstate', onBack, true)
        return () => window.removeEventListener('popstate', onBack, true)
    }, [finish])

    const answer = (yes) => {
        if (waiting.current?.yes !== undefined || !waiting.current) return
        waiting.current.yes = yes
        since.current = performance.now()
        dialog.current.close()
        if (window.history.state?.confirming) window.history.back() // see onBack: first the history is as before, then it is done
        else finish()
    }

    const open = useCallback((question) => {
        if (waiting.current) return null
        // Safari doesn't focus a button that is tapped.
        const active = document.activeElement
        const from = []
        for (let el = active.contains(clicked.current) ? clicked.current : active; el; el = el.parentElement) from.push(el)
        since.current = performance.now()
        window.history.pushState({ ...window.history.state, confirming: true }, '')
        const answered = new Promise((resolve) => {
            waiting.current = { from, href: window.location.href, resolve }
        })
        setBox({ question })
        return { answer: answered, outdate: (outdated) => setBox((now) => now && { ...now, outdated }) }
    }, [])

    return (
        <ConfirmContext.Provider value={open}>
            {children}
            {box && <Box {...box} dialog={dialog} onAnswer={answer} />}
        </ConfirmContext.Provider>
    )
}
