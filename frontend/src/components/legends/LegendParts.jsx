import React, { useState } from 'react'
import { initials } from '../../utils/football'
import { NOT_AVAILABLE, legendFlagUrl } from '../../utils/legends'
import { ShieldIcon } from './LegendIcons'

const external = { target: '_blank', rel: 'noreferrer' }

/** "Photo: Author, CC BY-SA 4.0", linked to the file's Commons page and the licence. */
export const PhotoCredit = ({ media, linked = true, className = '' }) => {
    if (!media) return null
    if (!linked) {
        return (
            <p className={`truncate text-[11px] text-fi-muted ${className}`} title={`Photo: ${media.author}, ${media.licence}`}>
                Photo: {media.author}, {media.licence}
            </p>
        )
    }
    return (
        <p className={`text-[11px] leading-snug text-fi-muted ${className}`}>
            Photo:{' '}
            <a href={media.source} {...external} className="underline decoration-fi-muted/50 hover:text-fi-text">
                {media.author}
            </a>
            ,{' '}
            {media.licence_url ? (
                <a href={media.licence_url} {...external} className="underline decoration-fi-muted/50 hover:text-fi-text">
                    {media.licence}
                </a>
            ) : (
                media.licence
            )}
            , via Wikimedia Commons
        </p>
    )
}

/** "From Wikipedia (CC BY-SA)" with a link to the article. */
export const WikiCredit = ({ url, lang = 'en', className = '' }) => (
    <p className={`text-xs text-fi-muted ${className}`}>
        From{' '}
        <a href={url} {...external} className="underline decoration-fi-muted/50 hover:text-fi-text">
            {lang === 'bn' ? 'Bengali Wikipedia' : 'Wikipedia'}
        </a>{' '}
        (
        <a href="https://creativecommons.org/licenses/by-sa/4.0/" {...external} className="underline decoration-fi-muted/50 hover:text-fi-text">
            CC BY-SA
        </a>
        )
    </p>
)

/** The licensed portrait, or the legend's initials when there is none (or it fails to load). */
export const LegendPortrait = ({ name, portrait, className = '', eager = false }) => {
    const [failed, setFailed] = useState(false)
    if (portrait?.url && !failed) {
        return (
            <img
                src={portrait.url}
                alt={`Portrait of ${name}`}
                loading={eager ? 'eager' : 'lazy'}
                decoding="async"
                referrerPolicy="no-referrer"
                width={portrait.width ?? undefined}
                height={portrait.height ?? undefined}
                onError={() => setFailed(true)}
                className={`object-cover object-top ${className}`}
            />
        )
    }
    return (
        <div
            role="img"
            aria-label={`${name}: no licensed photo`}
            className={`grid place-items-center bg-fi-inset font-display text-4xl font-bold text-fi-accent-light dark:bg-[#16203A] ${className}`}
        >
            {initials(name)}
        </div>
    )
}

/** A nation's flag (historic teams included), or nothing when we have none. */
export const LegendFlag = ({ nation, code, className = 'h-4 w-6' }) => {
    const [failed, setFailed] = useState(false)
    const src = legendFlagUrl(nation, code)
    if (!src || failed) return null
    return (
        <img
            src={src}
            alt=""
            loading="lazy"
            onError={() => setFailed(true)}
            className={`inline-block shrink-0 rounded-[3px] object-cover shadow-[0_0_0_1px_rgba(255,255,255,0.12)] ${className}`}
        />
    )
}

/** Club crest from our football-data cache, else a plain shield; the name is always shown. */
export const ClubCrest = ({ club }) => {
    const [failed, setFailed] = useState(false)
    return (
        <li className="flex w-[76px] flex-col items-center gap-1.5 text-center">
            <span className="grid size-12 place-items-center rounded-xl border border-fi-border bg-fi-inset p-1.5">
                {club.crest && !failed ? (
                    <img src={club.crest} alt="" loading="lazy" onError={() => setFailed(true)} className="size-full object-contain" />
                ) : (
                    <ShieldIcon className="size-7 text-fi-muted" />
                )}
            </span>
            <span className="line-clamp-2 text-[11px] leading-tight text-fi-text">{club.name}</span>
        </li>
    )
}

/** A label and its value, or "Not available". */
export const Fact = ({ label, children }) => {
    const empty = children == null || children === '' || (Array.isArray(children) && children.length === 0)
    return (
        <div className="min-w-0">
            <dt className="text-[11px] font-semibold uppercase tracking-[0.12em] text-fi-muted">{label}</dt>
            <dd className={`mt-1 break-words text-sm ${empty ? 'text-fi-muted' : 'text-fi-strong'}`}>{empty ? NOT_AVAILABLE : children}</dd>
        </div>
    )
}
