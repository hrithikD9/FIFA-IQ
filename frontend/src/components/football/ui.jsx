import React, { useState } from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { initials, teamCode } from '../../utils/football'
import { flagUrl } from '../../utils/flags'

const TONES = {
    neutral: 'bg-fi-strong/[0.06] text-fi-text',
    accent: 'bg-fi-accent/15 text-fi-accent-light',
    win: 'bg-fi-win/15 text-fi-win',
    draw: 'bg-fi-draw/15 text-fi-draw',
    loss: 'bg-fi-loss/15 text-fi-loss',
    live: 'bg-fi-live/15 text-fi-live',
    momentum: 'bg-fi-momentum/15 text-fi-momentum',
    opp: 'bg-fi-opp/15 text-fi-opp',
}

export const Card = ({ className = '', children, ...rest }) => (
    <div className={`rounded-2xl border border-fi-border bg-fi-surface ${className}`} {...rest}>
        {children}
    </div>
)

export const Inset = ({ className = '', children, ...rest }) => (
    <div className={`rounded-xl border border-fi-border/70 bg-fi-inset ${className}`} {...rest}>
        {children}
    </div>
)

export const Pill = ({ tone = 'neutral', dot = false, className = '', children }) => (
    <span
        className={`inline-flex h-[26px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-semibold ${TONES[tone] ?? TONES.neutral} ${className}`}
    >
        {dot && <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />}
        {children}
    </span>
)

export const Eyebrow = ({ className = '', children, ...rest }) => (
    <p className={`text-[11px] font-semibold uppercase tracking-[0.12em] text-fi-muted ${className}`} {...rest}>
        {children}
    </p>
)

/** Club crest (or a national team's flag), falling back to a short-code badge when missing or broken. */
export const CrestBadge = ({ team, size = 'md', className = '' }) => {
    const [failed, setFailed] = useState(() => new Set())
    const sizes = { xs: 'size-6 text-[8px]', sm: 'size-8 text-[10px]', md: 'size-11 text-xs', lg: 'size-16 text-base', xl: 'size-24 text-2xl' }
    const box = `${sizes[size] ?? sizes.md} shrink-0 ${size === 'xs' ? 'rounded-md' : 'rounded-xl'} border border-fi-border bg-fi-inset`
    const src = [team?.crest, flagUrl(team?.name)].find((u) => u && !failed.has(u))

    if (src) {
        return (
            <span className={`${box} grid place-items-center ${size === 'xs' ? 'p-0.5' : 'p-1.5'} ${className}`}>
                <img
                    src={src}
                    alt=""
                    loading="lazy"
                    onError={() => setFailed((f) => new Set(f).add(src))}
                    className="size-full object-contain"
                />
            </span>
        )
    }
    return (
        <span
            className={`${box} grid place-items-center font-display font-bold tracking-wide text-fi-accent-light ${className}`}
            aria-hidden="true"
        >
            {teamCode(team)}
        </span>
    )
}

const FLAG_SIZES = {
    xs: 'h-3 w-[18px] rounded-[2px] text-[6px]',
    sm: 'h-4 w-6 rounded-[3px] text-[7px]',
    md: 'h-5 w-[30px] rounded-[3px] text-[8px]',
    lg: 'h-8 w-12 rounded-md text-[11px]',
}

/**
 * A national team's flag (by name, any spelling the app uses), for inline use next
 * to the name. Teams without a known flag get a small code badge of the same size.
 */
export const Flag = ({ name, size = 'sm', className = '' }) => {
    const [failedSrc, setFailedSrc] = useState(null)
    const src = flagUrl(name)
    const box = `${FLAG_SIZES[size] ?? FLAG_SIZES.sm} inline-block shrink-0 overflow-hidden align-middle`
    if (src && src !== failedSrc) {
        return (
            <img
                src={src}
                alt=""
                loading="lazy"
                onError={() => setFailedSrc(src)}
                className={`${box} object-cover shadow-[0_0_0_1px_rgba(255,255,255,0.12)] ${className}`}
            />
        )
    }
    return (
        <span
            className={`${box} grid place-items-center bg-fi-strong/[0.08] font-bold leading-none text-fi-muted ${className}`}
            aria-hidden="true"
        >
            {teamCode({ name })}
        </span>
    )
}

/** A national team's flag followed by its name (inline). */
export const Nation = ({ name, size = 'xs', className = '' }) => (
    <span className={`inline-flex items-center gap-1.5 ${className}`}>
        <Flag name={name} size={size} />
        {name}
    </span>
)

/** Player or user photo, falling back to initials. */
export const PlayerAvatar = ({ name, photoUrl, size = 'md', className = '' }) => {
    const [failed, setFailed] = useState(false)
    const sizes = {
        xs: 'size-8 rounded-full text-[10px]',
        sm: 'size-10 rounded-full text-sm',
        md: 'size-12 rounded-full text-base',
        lg: 'size-40 rounded-2xl text-4xl',
    }
    const box = `${sizes[size] ?? sizes.md} shrink-0 overflow-hidden border border-fi-border bg-fi-inset dark:bg-[#16203A]`
    if (photoUrl && !failed) {
        return (
            <span className={`${box} block ${className}`}>
                <img src={photoUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="size-full object-cover object-top" />
            </span>
        )
    }
    return (
        <span className={`${box} grid place-items-center font-display font-bold text-fi-accent-light ${className}`} aria-hidden="true">
            {initials(name)}
        </span>
    )
}

/** Tabs / filters. `options` = [{ value, label, tour }]; `tour` marks a button as a tour target. */
export const Segmented = ({ options, value, onChange, label, className = '', ...rest }) => (
    <div
        {...rest}
        role="radiogroup"
        aria-label={label}
        className={`no-scrollbar inline-flex max-w-full flex-wrap overflow-x-auto rounded-xl border border-fi-border bg-fi-surface p-1 sm:flex-nowrap ${className}`}
    >
        {options.map((opt) => {
            const active = opt.value === value
            return (
                <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-tour={opt.tour}
                    onClick={() => onChange(opt.value)}
                    className={`min-h-9 whitespace-nowrap rounded-[9px] px-3.5 text-sm font-medium transition-colors ${
                        active ? 'bg-fi-accent text-fi-on-accent' : 'text-fi-muted hover:text-fi-text'
                    }`}
                >
                    {opt.label}
                </button>
            )
        })}
    </div>
)

export const Button = ({ variant = 'secondary', className = '', children, ...rest }) => {
    const styles =
        variant === 'primary'
            ? 'bg-fi-accent text-fi-on-accent hover:bg-fi-accent-hover'
            : 'border border-fi-border bg-fi-surface text-fi-text hover:border-fi-accent/50'
    return (
        <button
            type="button"
            className={`inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${styles} ${className}`}
            {...rest}
        >
            {children}
        </button>
    )
}

/** On/off switch. `label` names it for screen readers. */
export const Switch = ({ checked, onChange, label, disabled = false }) => (
    <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
            checked ? 'border-fi-accent bg-fi-accent' : 'border-fi-border bg-fi-inset'
        }`}
    >
        <span
            className={`absolute top-0.5 size-[18px] rounded-full transition-all ${checked ? 'left-[22px] bg-fi-on-accent' : 'left-0.5 bg-fi-muted'}`}
            aria-hidden="true"
        />
    </button>
)

export const SectionHeader = ({ badge, title, subtitle, right, ...rest }) => (
    <div className="flex flex-wrap items-center justify-between gap-3" {...rest}>
        <div className="flex min-w-0 items-center gap-3">
            {badge}
            <div className="min-w-0">
                <h2 className="font-display text-xl font-semibold text-fi-strong">{title}</h2>
                {subtitle && <p className="text-[13px] text-fi-muted">{subtitle}</p>}
            </div>
        </div>
        {right}
    </div>
)

export const Skeleton = ({ className = '' }) => (
    <div data-loading className={`animate-pulse rounded-2xl border border-fi-border bg-fi-surface ${className}`} aria-hidden="true" />
)

// `as`: the title's element; "h1" when the error is the whole page, so the page still has a heading.
export const ErrorState = ({ error, onRetry, title = "Couldn't load football data", className = '', as = 'p' }) => {
    const Title = as
    return (
        <Card role="alert" className={`flex flex-col items-center gap-3 px-6 py-10 text-center ${className}`}>
            <AlertTriangle className="size-6 text-fi-momentum" aria-hidden="true" />
            <Title className="font-medium text-fi-text">{title}</Title>
            <p className="max-w-md text-sm text-fi-muted">{error?.message || 'Something went wrong.'}</p>
            {onRetry && (
                <Button onClick={onRetry}>
                    <RefreshCw className="size-4" aria-hidden="true" /> Try again
                </Button>
            )}
        </Card>
    )
}

export const EmptyState = ({ title, children, className = '', as = 'p' }) => {
    const Title = as
    return (
        <Card className={`px-6 py-10 text-center ${className}`}>
            <Title className="font-medium text-fi-text">{title}</Title>
            {children && <p className="mx-auto mt-1 max-w-md text-sm text-fi-muted">{children}</p>}
        </Card>
    )
}

export const StaleNotice = ({ meta }) =>
    meta?.stale ? (
        <p className="text-xs text-fi-momentum">
            Showing saved data from {new Date(meta.fetched_at).toLocaleString()} — the data provider is temporarily unavailable.
        </p>
    ) : null

const FORM_TONES = {
    W: 'bg-fi-win/15 text-fi-win',
    D: 'bg-fi-draw/15 text-fi-draw',
    L: 'bg-fi-loss/15 text-fi-loss',
}
const FORM_NAMES = { W: 'Win', D: 'Draw', L: 'Loss' }

/** W/D/L squares, most recent first. */
export const FormChips = ({ form, className = '' }) => (
    <ol className={`flex gap-1.5 ${className}`} aria-label={`Recent form: ${form.map((r) => FORM_NAMES[r]).join(', ')}`}>
        {form.map((result, i) => (
            <li
                key={i}
                aria-hidden="true"
                className={`grid size-7 place-items-center rounded-md text-xs font-bold ${FORM_TONES[result] ?? ''}`}
            >
                {result}
            </li>
        ))}
    </ol>
)
