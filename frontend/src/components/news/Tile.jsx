import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
// eslint-disable-next-line import/no-unresolved -- Vite's own suffix: the file's text
import picture from '../notifications/goal-card.svg?raw'
import NewTab from './NewTab'

// Our own drawing from the goal alert, without its word.
const GOAL = picture.replace(/viewBox="[^"]*"/, 'viewBox="330 0 760 470"').replace(/<text.*<\/text>/, '')
const TURN_MS = 7000
const APART_MS = 1400 // so that the tiles don't all turn at once

const Dots = ({ count, at, big, className }) => (
    <span aria-hidden="true" className={`${className} shrink-0 gap-[5px]`}>
        {Array.from({ length: count }, (_, i) => (
            <span key={i} className={`size-[7px] rounded-full ${big ? 'bg-white' : 'bg-fi-accent'} ${i === at ? '' : 'opacity-35'}`} />
        ))}
    </span>
)

/**
 * One tile. `items` = [{ title, by, url or to }], one at a time: the others are inert. They all lie in the same place, so the tile is as high as
 * its longest headline and none is shortened. It waits while the mouse or the focus is on it.
 */
const Tile = ({ title, icon, items, big = false, turns, place }) => {
    const Icon = icon
    const [turned, setTurned] = useState(0)
    const [mouse, setMouse] = useState(false)
    const [focus, setFocus] = useState(false)
    const at = turned % items.length
    const moving = turns && !mouse && !focus && items.length > 1

    useEffect(() => {
        if (!moving) return undefined
        const id = setTimeout(() => setTurned(turned + 1), TURN_MS + (turned ? 0 : place * APART_MS))
        return () => clearTimeout(id)
    }, [moving, turned, place])

    return (
        <article
            onPointerEnter={(e) => e.pointerType !== 'touch' && setMouse(true)}
            onPointerLeave={() => setMouse(false)}
            onFocus={() => setFocus(true)}
            onBlur={() => setFocus(false)}
            className={`relative flex min-w-0 flex-col gap-4 overflow-hidden rounded-[20px] border ${
                big ? 'min-h-[280px] border-[#27503A] bg-[#102A1C] p-5 @4xl:min-h-[392px] @4xl:p-6' : 'min-h-[196px] border-fi-border bg-fi-surface p-4 odd:last:col-span-2 @4xl:min-h-[188px] @4xl:p-5'
            }`}
        >
            {big && (
                <div aria-hidden="true" className="absolute inset-0">
                    <div className="size-full [&_svg]:size-full" dangerouslySetInnerHTML={{ __html: GOAL }} />
                    <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(9,20,14,.35),rgba(9,20,14,.12)_28%)]" />
                </div>
            )}
            <div className={`relative z-10 flex items-center justify-between gap-2.5 ${big ? 'mb-10 @4xl:mb-20' : ''}`}>
                <h3 className={`flex min-w-0 items-center gap-2 text-sm font-semibold ${big ? 'text-white' : 'text-fi-accent-light'}`}>
                    <Icon className="size-[18px] shrink-0" aria-hidden="true" />
                    <span className="min-w-0 break-words">{title}</span>
                </h3>
                {items.length > 1 && <Dots count={items.length} at={at} big={big} className={big ? 'flex' : 'hidden @4xl:flex'} />}
            </div>
            <ul className={`relative grid items-end ${big ? 'mt-auto' : 'flex-1'}`}>
                {/* The shade starts above the longest headline, so that no text lies on the bright part of the drawing. */}
                {big && <li aria-hidden="true" className="absolute -inset-x-6 -top-20 -bottom-6 bg-[linear-gradient(180deg,transparent,rgba(9,20,14,.94)_88px)]" />}
                {items.map((item, i) => {
                    const inside = (
                        <>
                            <span className={`font-display leading-[1.25] font-semibold text-balance break-words ${big ? 'text-2xl text-white @4xl:text-[32px]' : 'text-[17px] text-fi-strong @4xl:text-[22px]'}`}>{item.title}</span>
                            <span className={`text-sm ${big ? 'text-[#D5E3D9]' : 'text-fi-muted'}`}>{item.by}</span>
                        </>
                    )
                    const look = 'flex flex-col gap-1.5 rounded-lg hover:underline hover:underline-offset-4'
                    return (
                        <li
                            key={item.url ?? item.to}
                            inert={i !== at}
                            className={`relative [grid-area:1/1] min-w-0 transition-[opacity,translate,visibility] duration-300 motion-reduce:transition-none ${i === at ? '' : 'invisible translate-y-2 opacity-0'}`}
                        >
                            {item.to ? (
                                <Link to={item.to} className={look}>
                                    {inside}
                                </Link>
                            ) : (
                                <NewTab to={item.url} className={look}>
                                    {inside}
                                </NewTab>
                            )}
                        </li>
                    )
                })}
            </ul>
            {!big && items.length > 1 && <Dots count={items.length} at={at} className="flex @4xl:hidden" />}
        </article>
    )
}

export default Tile
