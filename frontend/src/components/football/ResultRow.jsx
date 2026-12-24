import React from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { CrestBadge } from './ui'
import KickoffCountdown from './KickoffCountdown'
import WatchToggle from './WatchToggle'
import { STATUS_LABELS, formatKickoff, formatMatchDate, resultFor, teamCode } from '../../utils/football'

const RESULT_TONES = { W: 'text-fi-win', D: 'text-fi-draw', L: 'text-fi-loss' }
const COUNTDOWN_STATUSES = new Set(['scheduled', 'postponed', 'suspended', 'cancelled'])

/**
 * Compact one-line match row linking to its scorecard. With `perspectiveTeamId`
 * a W/D/L marker is shown for that team. Upcoming matches show the time to kick-off
 * and a "Notify me" toggle (beside the link, not inside it).
 */
const ResultRow = ({
    match,
    perspectiveTeamId,
    showCompetition = true,
    showDate = true,
    showMeta = true,
    compact = false,
}) => {
    const { home_team: home, away_team: away, score, status } = match
    const finished = status === 'finished'
    const winner = finished ? score.winner : null
    const result = perspectiveTeamId != null ? resultFor(match, perspectiveTeamId) : null
    const hasScore = score.home != null && score.away != null
    const meta = [
        showCompetition && match.competition?.name,
        // Unfinished rows already show the kick-off time on the left.
        showDate ? formatMatchDate(match.utc_date) : finished && `Kick-off ${formatKickoff(match.utc_date)}`,
    ]
        .filter(Boolean)
        .join(' · ')

    const countdown = !result && COUNTDOWN_STATUSES.has(status)
    // A compact row is too narrow for a kick-off time ("06:30 PM") beside the teams, so it goes above them.
    const stacked = compact && !result && !finished

    return (
        <div className="group flex items-center rounded-xl border border-fi-border/70 bg-fi-inset transition-colors hover:border-fi-accent/40">
        <Link
            to={`/results/${match.id}`}
            className={`flex min-h-16 min-w-0 flex-1 rounded-xl px-3 py-2.5 sm:px-4 ${stacked ? 'flex-col justify-center gap-1.5' : 'items-center gap-2 sm:gap-3'}`}
        >
            <span
                className={`${stacked ? 'flex items-center justify-center gap-2' : 'grid place-items-center'} shrink-0 whitespace-nowrap text-xs font-bold ${compact ? 'min-w-6' : 'min-w-6 sm:min-w-9'} ${result ? RESULT_TONES[result] : 'text-fi-muted'}`}
                title={result ? undefined : STATUS_LABELS[status]}
            >
                {result ?? (finished ? 'FT' : formatKickoff(match.utc_date))}
                {countdown && <KickoffCountdown match={match} className={`text-[11px] font-normal ${stacked ? '' : 'mt-0.5 max-sm:max-w-14 max-sm:whitespace-normal max-sm:text-center max-sm:leading-tight'}`} />}
            </span>

            <div
                className={`grid min-w-0 grid-cols-[1fr_auto_1fr] items-center ${stacked ? '' : 'flex-1'} ${compact ? 'gap-1.5' : 'gap-1.5 sm:min-w-64 sm:gap-3'}`}
            >
                <span className={`flex min-w-0 items-center justify-end ${compact ? 'gap-1.5' : 'gap-2'}`}>
                    <span className={`${compact ? 'shrink-0' : 'max-sm:shrink-0 sm:truncate'} text-sm font-semibold ${winner && winner !== 'home' ? 'text-fi-muted' : 'text-fi-strong'}`}>
                        <span className={compact ? '' : 'sm:hidden'}>{teamCode(home)}</span>
                        {!compact && <span className="max-sm:hidden">{home?.short_name ?? 'TBD'}</span>}
                    </span>
                    {compact ? <CrestBadge team={home} size="xs" /> : <CrestBadge team={home} size="sm" className="max-sm:size-6" />}
                </span>
                <span className={`text-center font-display text-base font-bold tabular-nums text-fi-strong ${compact ? 'min-w-11' : 'min-w-14'} ${countdown ? 'max-sm:min-w-6' : ''}`}>
                    {hasScore ? `${score.home} – ${score.away}` : 'vs'}
                </span>
                <span className={`flex min-w-0 items-center ${compact ? 'gap-1.5' : 'gap-2'}`}>
                    {compact ? <CrestBadge team={away} size="xs" /> : <CrestBadge team={away} size="sm" className="max-sm:size-6" />}
                    <span className={`${compact ? 'shrink-0' : 'max-sm:shrink-0 sm:truncate'} text-sm font-semibold ${winner && winner !== 'away' ? 'text-fi-muted' : 'text-fi-strong'}`}>
                        <span className={compact ? '' : 'sm:hidden'}>{teamCode(away)}</span>
                        {!compact && <span className="max-sm:hidden">{away?.short_name ?? 'TBD'}</span>}
                    </span>
                </span>
            </div>

            <span className={`hidden max-w-64 min-w-0 truncate text-right text-xs text-fi-muted ${compact || !showMeta ? '' : 'md:block'}`} title={meta}>
                {meta}
            </span>
            <ChevronRight className={`size-4 shrink-0 text-fi-muted group-hover:text-fi-accent ${stacked ? 'hidden' : countdown ? 'max-sm:hidden' : ''}`} aria-hidden="true" />
        </Link>
        <WatchToggle match={match} className="mr-1.5 max-sm:size-9 sm:mr-3" />
        </div>
    )
}

export default ResultRow
