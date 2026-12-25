import React from 'react'
import { X } from 'lucide-react'
import { formatKickoff, formatMatchDate, timeAgo } from '../../utils/football'
import { isNotice, kindMeta } from '../../utils/notifications'

/** One notification: icon or crest, title, body, time and an unread dot. */
const NotificationItem = ({ n, onOpen, onRemove, compact = false }) => {
    const meta = kindMeta(n.kind)
    const kickoff = n.data?.kickoff
    const unread = !n.read_at
    return (
        <li className="group relative">
            <button
                type="button"
                onClick={() => onOpen(n)}
                className={`flex w-full items-start gap-3 rounded-xl text-left transition-colors hover:bg-fi-strong/[0.04] ${compact ? 'px-3 py-2.5' : 'px-4 py-3.5'} ${
                    onRemove ? 'pr-12' : ''
                }`}
            >
                <span className={`relative grid size-10 shrink-0 place-items-center rounded-xl ${meta.tone}`}>
                    {n.image ? (
                        <img src={n.image} alt="" loading="lazy" className="size-6 object-contain" />
                    ) : (
                        <meta.icon className="size-5" aria-hidden="true" />
                    )}
                    {n.image && (
                        <span className={`absolute -right-1 -bottom-1 grid size-5 place-items-center rounded-full border border-fi-surface ${meta.tone} bg-fi-surface`}>
                            <meta.icon className="size-3" aria-hidden="true" />
                        </span>
                    )}
                </span>
                <span className="min-w-0 flex-1">
                    <span className={`block text-sm leading-snug ${unread ? 'font-semibold text-fi-strong' : 'text-fi-text'}`}>{n.title}</span>
                    {n.body && <span className={`mt-0.5 text-[13px] leading-snug text-fi-muted ${isNotice(n) ? 'line-clamp-2' : 'block'}`}>{n.body}</span>}
                    <span className="mt-1 block text-xs text-fi-muted">
                        {kickoff && (
                            <span className="font-semibold text-fi-accent-light">
                                {formatMatchDate(kickoff)}, {formatKickoff(kickoff)} ·{' '}
                            </span>
                        )}
                        {timeAgo(n.created_at)}
                    </span>
                </span>
                {unread && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-fi-accent" aria-label="Unread" />}
            </button>
            {onRemove && (
                <button
                    type="button"
                    onClick={() => onRemove(n.id)}
                    aria-label={`Delete notification: ${n.title}`}
                    className="absolute top-3 right-3 grid size-8 place-items-center rounded-lg text-fi-muted opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-fi-loss/10 hover:text-fi-loss focus:opacity-100"
                >
                    <X className="size-4" aria-hidden="true" />
                </button>
            )}
        </li>
    )
}

export default NotificationItem
