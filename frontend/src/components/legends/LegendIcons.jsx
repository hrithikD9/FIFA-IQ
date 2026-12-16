import React from 'react'

// Our own simple line icons for achievements (no official trophy or competition logos),
// drawn in the same 24px, currentColor style as the rest of the app's icons.

const Svg = ({ className = 'size-5', children }) => (
    <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
        focusable="false"
    >
        {children}
    </svg>
)

/** A generic cup: team honours. */
export const CupIcon = ({ className }) => (
    <Svg className={className}>
        <path d="M7 4h10v4a5 5 0 0 1-10 0V4Z" />
        <path d="M7 6H4.5a2.5 2.5 0 0 0 2.6 3.5M17 6h2.5a2.5 2.5 0 0 1-2.6 3.5" />
        <path d="M12 13v4M8.5 20h7M9.5 17h5v3h-5z" />
    </Svg>
)

/** A plain ball: player-of-the-year awards. */
export const BallIcon = ({ className }) => (
    <Svg className={className}>
        <circle cx="12" cy="12" r="8.5" />
        <path d="m12 8.2 3.4 2.5-1.3 4h-4.2l-1.3-4L12 8.2Z" />
        <path d="M12 8.2V3.5M15.4 10.7l4.4-1.4M14.1 14.7l2.7 3.8M9.9 14.7l-2.7 3.8M8.6 10.7 4.2 9.3" />
    </Svg>
)

/** A medal on a ribbon: other individual awards, Olympic medals. */
export const MedalIcon = ({ className }) => (
    <Svg className={className}>
        <path d="M8 3h3l1.5 5M16 3h-3l-1.5 5" />
        <circle cx="12" cy="15" r="5.5" />
        <path d="m12 12.3.9 1.8 2 .3-1.45 1.4.35 2-1.8-.95-1.8.95.35-2-1.45-1.4 2-.3.9-1.8Z" />
    </Svg>
)

/** A boot: goalscoring awards. */
export const BootIcon = ({ className }) => (
    <Svg className={className}>
        <path d="M6 4h5v6.5c2.5.4 5.5 1.3 8 3.2.9.7 1.3 1.6 1.3 2.6V17H3.5v-3.2L6 10V4Z" />
        <path d="M3.5 17v1.5h17V17M11 10.5 9.5 12M13.5 11.2 12 12.7" />
        <path d="M6.5 18.5v1.5M10.5 18.5v1.5M14.5 18.5v1.5" />
    </Svg>
)

/** A plain shield: a club without a crest we can show. */
export const ShieldIcon = ({ className }) => (
    <Svg className={className}>
        <path d="M12 3 4.5 5.5v6c0 4.6 3.1 8 7.5 9.5 4.4-1.5 7.5-4.9 7.5-9.5v-6L12 3Z" />
    </Svg>
)

const ACHIEVEMENT_ICONS = { cup: CupIcon, ball: BallIcon, medal: MedalIcon, boot: BootIcon }

/** The icon for `kind` (cup, ball, medal or boot). */
export const AchievementIcon = ({ kind, className }) => {
    const Icon = ACHIEVEMENT_ICONS[kind] ?? MedalIcon
    return <Icon className={className} />
}
