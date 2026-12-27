import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Clock, Coffee, Flag, Hash, Lightbulb, PawPrint, Plane, Search, Smile, Trophy, Users, X } from 'lucide-react'
import { EmojiPicker } from 'frimousse'
import { GROUPS, emojiFor } from './emojiData'
import { EMOJI_FONT } from './reactionList'

const ICONS = [Smile, Users, PawPrint, Coffee, Plane, Trophy, Lightbulb, Hash, Flag] // as GROUPS
const HANDS = { none: ['✋', 'Yellow'], light: ['✋🏻', 'Light'], 'medium-light': ['✋🏼', 'Medium-light'], medium: ['✋🏽', 'Medium'], 'medium-dark': ['✋🏾', 'Medium-dark'], dark: ['✋🏿', 'Dark'] }
const KEY = 'fi-emoji' // in this browser: { tone, recent }
const KEPT = 9
const WIDTH = 368
const HEIGHT = 432
const GAP = 8

const WIDE = '(min-width: 640px)' // Tailwind's sm
const subscribe = (onChange) => {
    const query = window.matchMedia?.(WIDE)
    query?.addEventListener('change', onChange)
    return () => query?.removeEventListener('change', onChange)
}
const isWide = () => window.matchMedia?.(WIDE).matches ?? true

const ICON_BUTTON = 'grid h-10 min-w-0 flex-1 place-items-center rounded-lg text-fi-muted hover:bg-fi-strong/[0.06] hover:text-fi-strong focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-fi-accent-light after:hidden!'
const ON = 'bg-fi-accent/15 text-fi-strong!'

const remembered = () => {
    try {
        const { tone, recent } = JSON.parse(window.localStorage.getItem(KEY)) ?? {}
        return { tone: tone in HANDS ? tone : 'none', recent: Array.isArray(recent) ? recent.filter((e) => typeof e === 'string') : [] }
    } catch {
        return { tone: 'none', recent: [] }
    }
}
const remember = (next) => {
    try {
        window.localStorage.setItem(KEY, JSON.stringify(next))
    } catch {
        // Private mode: until the page is closed.
    }
}

/** A row of buttons that is one stop for the Tab key: the arrow keys move in it. */
const Bar = ({ label, children, className = '' }) => {
    const bar = useRef(null)
    const move = (e) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
        if (!step) return
        e.preventDefault()
        const buttons = [...bar.current.querySelectorAll('button:enabled')]
        const next = buttons[(buttons.indexOf(document.activeElement) + step + buttons.length) % buttons.length]
        buttons.forEach((b) => (b.tabIndex = b === next ? 0 : -1))
        next.focus()
    }
    return (
        <div ref={bar} role="toolbar" aria-label={label} onKeyDown={move} className={`flex ${className}`}>
            {children}
        </div>
    )
}

const Header = ({ category, ...props }) => (
    <div {...props} data-group={category.label} className="bg-fi-surface px-2 pt-2 pb-1 text-xs font-semibold text-fi-muted">
        {category.label}
    </div>
)
const Row = (props) => <div {...props} className="px-1" />
// Its width is one of 8 or 9 columns (`columns` below), also in a row that isn't full.
const Emoji = ({ emoji, ...props }) => (
    <button
        {...props}
        type="button"
        className={`grid h-11 w-1/8 place-items-center rounded-lg text-2xl leading-none after:hidden! sm:h-9 sm:w-1/9 sm:text-[22px] ${emoji.isActive ? 'bg-fi-accent/25 outline-2 -outline-offset-2 outline-fi-accent-light' : ''}`}
    >
        {emoji.emoji}
    </button>
)
const PARTS = { CategoryHeader: Header, Row, Emoji }

/** Where the box is on large screens: under the reactions, or above them if there is no room, always inside the window. */
const placeOf = ({ left, top, bottom }) => {
    const above = bottom + GAP + HEIGHT > window.innerHeight - GAP && top - GAP - HEIGHT >= GAP
    return { left: `min(${left}px, 100vw - ${WIDTH + 2 * GAP}px)`, top: `max(${GAP}px, min(${above ? top - GAP - HEIGHT : bottom + GAP}px, 100dvh - ${HEIGHT + GAP}px))`, width: WIDTH, height: `min(${HEIGHT}px, 100dvh - ${2 * GAP}px)` }
}

/**
 * All emoji: search, groups, recently used ones and skin tones. A sheet from the bottom on phones; on larger screens a box next to
 * `beside`, the rectangle of the reactions. `leftOut`: the ones the server refuses. `onPick(emoji)` is called after the box has closed. Load it with import(): it is big.
 */
const EmojiBox = ({ beside, leftOut, onPick, onClose }) => {
    const wide = useSyncExternalStore(subscribe, isWide)
    const dialog = useRef(null)
    const search = useRef(null)
    const viewport = useRef(null)
    const hand = useRef(null)
    const picked = useRef(null)
    const [data] = useState(() => emojiFor(leftOut))
    const [resolve] = useState(() => () => data)
    const [place] = useState(() => placeOf(beside))
    const [{ tone, recent }, setKept] = useState(remembered)
    const [text, setText] = useState('')
    const [tones, setTones] = useState(false)
    const [group, setGroup] = useState(GROUPS[0].label)

    const [names] = useState(() => new Map(data.emojis.flatMap((e) => [[e.emoji, e.label], ...Object.entries(e.skins ?? {}).map(([t, sign]) => [sign, `${e.label}, ${t.replace('-', ' ')} skin tone`])])))
    const columns = wide ? 9 : 8
    const lately = recent.filter((e) => names.has(e)).slice(0, columns)

    useEffect(() => {
        if (!dialog.current.open) dialog.current.showModal()
        // On a phone the keyboard would cover half of the emoji.
        if (window.matchMedia?.('(pointer: fine)').matches) search.current.focus()
        else dialog.current.focus()
    }, [])

    const keep = (change) => {
        const next = { tone, recent, ...change }
        setKept(next)
        remember(next)
    }
    const pick = (emoji) => {
        keep({ recent: [emoji, ...recent.filter((e) => e !== emoji)].slice(0, KEPT) })
        picked.current = emoji
        dialog.current.close()
    }

    const headers = () => [...viewport.current.querySelectorAll('[data-group]')].filter((el) => !el.closest('[aria-hidden]'))
    const topOf = (header) => header.closest('[frimousse-category]').offsetTop
    const go = (label, byKeyboard) => {
        const header = headers().find((el) => el.dataset.group === label)
        if (!header) return
        viewport.current.scrollTop = topOf(header)
        setGroup(label)
        if (!byKeyboard) return
        // The arrow keys go on from the first emoji of the group.
        search.current.focus()
        const before = GROUPS.slice(0, GROUPS.findIndex((g) => g.label === label))
        const row = before.reduce((n, g) => n + Math.ceil(data.emojis.filter((e) => e.category === g.index).length / columns), 0)
        const begin = (tries) => {
            const first = viewport.current?.querySelector(`[aria-rowindex="${row}"] button`)
            if (first) first.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
            else if (tries) requestAnimationFrame(() => begin(tries - 1))
        }
        requestAnimationFrame(() => begin(10))
    }
    const scrolled = () => setGroup(headers().findLast((el) => topOf(el) <= viewport.current.scrollTop + 1)?.dataset.group ?? GROUPS[0].label)

    return (
        <dialog
            ref={dialog}
            role="dialog" // the page tours look for this attribute
            aria-label="Choose an emoji"
            tabIndex={-1}
            style={wide ? place : undefined}
            onClick={(e) => e.target === dialog.current && dialog.current.close()} // beside the box
            onKeyDown={(e) => e.key === 'Escape' && e.stopPropagation()} // closes only this, not the quick reactions behind it
            onClose={() => {
                onClose()
                if (picked.current) onPick(picked.current)
            }}
            className="fixed m-0 max-h-none max-w-none overflow-hidden border-fi-border bg-fi-surface p-0 font-body text-fi-text shadow-2xl outline-none max-sm:inset-x-0 max-sm:top-auto max-sm:bottom-0 max-sm:h-[min(75dvh,32rem)] max-sm:w-full max-sm:rounded-t-2xl max-sm:border-t max-sm:backdrop:bg-black/60 sm:rounded-2xl sm:border sm:backdrop:bg-transparent"
        >
            <EmojiPicker.Root
                columns={columns}
                skinTone={tone}
                resolveEmojiData={resolve}
                onEmojiSelect={({ emoji }) => pick(emoji)}
                className="flex h-full flex-col"
                style={{ '--frimousse-emoji-font': EMOJI_FONT.fontFamily }}
            >
                <div className="flex items-center gap-1 p-2">
                    <div className="relative min-w-0 flex-1">
                        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fi-muted" aria-hidden="true" />
                        <EmojiPicker.Search
                            ref={search}
                            type="text" // with "search", Escape would only empty it
                            value={text}
                            onChange={(e) => setText(e.target.value)}
                            aria-label="Search emoji"
                            placeholder="Search emoji"
                            className="h-10 w-full rounded-xl border border-fi-border bg-fi-inset pr-3 pl-9 text-base text-fi-strong placeholder:text-fi-muted focus:border-fi-accent focus:outline-none sm:text-sm"
                        />
                    </div>
                    <button
                        ref={hand}
                        type="button"
                        aria-expanded={tones}
                        aria-label={`Skin tone: ${HANDS[tone][1]}`}
                        title="Skin tone"
                        onClick={() => setTones(!tones)}
                        style={EMOJI_FONT}
                        className={`${ICON_BUTTON} w-10 flex-none! text-xl ${tones ? ON : ''}`}
                    >
                        {HANDS[tone][0]}
                    </button>
                    <button type="button" aria-label="Close" title="Close" onClick={() => dialog.current.close()} className={`${ICON_BUTTON} w-10 flex-none!`}>
                        <X className="size-5" aria-hidden="true" />
                    </button>
                </div>
                {tones ? (
                    <Bar key="tones" label="Skin tone" className="border-b border-fi-border px-2 pb-1">
                        {Object.entries(HANDS).map(([key, [sign, name]]) => (
                            <button
                                key={key}
                                type="button"
                                aria-label={name}
                                aria-pressed={key === tone}
                                tabIndex={key === tone ? 0 : -1}
                                onClick={() => {
                                    keep({ tone: key })
                                    setTones(false)
                                    hand.current.focus()
                                }}
                                style={EMOJI_FONT}
                                className={`${ICON_BUTTON} text-xl ${key === tone ? ON : ''}`}
                            >
                                {sign}
                            </button>
                        ))}
                    </Bar>
                ) : (
                    <Bar key="groups" label="Groups" className="border-b border-fi-border px-2 pb-1">
                        {GROUPS.map(({ label }, i) => {
                            const Icon = ICONS[i]
                            const here = !text && label === group
                            return (
                                <button
                                    key={label}
                                    type="button"
                                    aria-label={label}
                                    title={label}
                                    aria-current={here || undefined}
                                    disabled={Boolean(text)}
                                    tabIndex={label === group ? 0 : -1}
                                    onClick={(e) => go(label, e.detail === 0)}
                                    className={`${ICON_BUTTON} disabled:opacity-40 ${here ? ON : ''}`}
                                >
                                    <Icon className="size-[18px]" aria-hidden="true" />
                                </button>
                            )
                        })}
                    </Bar>
                )}
                {!text && lately.length > 0 && (
                    <div className="border-b border-fi-border px-1 pb-1">
                        <p className="flex items-center gap-1 px-1 pt-2 pb-1 text-xs font-semibold text-fi-muted">
                            <Clock className="size-3" aria-hidden="true" /> Recently used
                        </p>
                        <Bar label="Recently used" className="grid!">
                            {lately.map((sign, i) => (
                                <button
                                    key={sign}
                                    type="button"
                                    aria-label={names.get(sign)}
                                    title={names.get(sign)}
                                    tabIndex={i ? -1 : 0}
                                    onClick={() => pick(sign)}
                                    style={{ ...EMOJI_FONT, gridRow: 1 }}
                                    className={`${ICON_BUTTON} h-11! text-2xl leading-none sm:h-9! sm:text-[22px]`}
                                >
                                    {sign}
                                </button>
                            ))}
                        </Bar>
                    </div>
                )}
                <EmojiPicker.Viewport ref={viewport} onScroll={scrolled} className="min-h-0 flex-1 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-fi-accent-light">
                    <EmojiPicker.Loading className="block p-4 text-sm text-fi-muted">Loading…</EmojiPicker.Loading>
                    <EmojiPicker.Empty className="block p-4 text-sm text-fi-muted">{({ search: wanted }) => `No emoji found for “${wanted}”.`}</EmojiPicker.Empty>
                    <EmojiPicker.List components={PARTS} aria-label="Emoji" className="pb-[env(safe-area-inset-bottom)] select-none" />
                </EmojiPicker.Viewport>
                {wide && (
                    <div className="flex h-10 shrink-0 items-center gap-2 border-t border-fi-border px-3 text-sm text-fi-muted" aria-hidden="true">
                        <EmojiPicker.ActiveEmoji>
                            {({ emoji }) =>
                                emoji ? (
                                    <>
                                        <span className="text-xl" style={EMOJI_FONT}>
                                            {emoji.emoji}
                                        </span>
                                        <span className="truncate">{emoji.label}</span>
                                    </>
                                ) : (
                                    'Choose an emoji'
                                )
                            }
                        </EmojiPicker.ActiveEmoji>
                    </div>
                )}
            </EmojiPicker.Root>
        </dialog>
    )
}

export default EmojiBox
