import React from 'react'
import { ExternalLink } from 'lucide-react'
import { useNow } from '../../hooks/useNow'
import { timeAgo } from '../../utils/football'
import { Button } from '../football/ui'
import NewTab from './NewTab'
import { TOPICS } from './topics'

const Row = ({ item, club, now }) => {
    const label = TOPICS[item.topic] ?? (club?.yours && item.clubs.includes(club.id) ? 'Your club' : null)
    return (
        <li className="border-t border-fi-border">
            <NewTab to={item.url} className="group flex items-center gap-3 py-4 sm:gap-4">
                <span className="min-w-0 flex-1">
                    <span className="block text-[17px] leading-[1.4] font-semibold break-words text-fi-strong group-hover:underline group-hover:underline-offset-4">{item.title}</span>
                    <span className="mt-1 block text-sm text-fi-muted">
                        {item.source} · {timeAgo(item.at, now)}
                    </span>
                </span>
                {label && <span className="shrink-0 rounded-lg bg-fi-accent/15 px-2.5 py-1 text-[13px] font-semibold whitespace-nowrap text-fi-accent-light">{label}</span>}
                <ExternalLink className="size-[18px] shrink-0 text-fi-muted" aria-hidden="true" />
            </NewTab>
        </li>
    )
}

/** Rows of headlines with "Show more". `pages`: from useNewsPages. `items`: those to list, if not all of them. */
const NewsList = ({ pages, items = pages.items, club }) => {
    const now = useNow()
    return (
        <div className="flex min-w-0 flex-col gap-5">
            {items.length > 0 && (
                <ul className="border-b border-fi-border">
                    {items.map((item) => (
                        <Row key={item.id} item={item} club={club} now={now} />
                    ))}
                </ul>
            )}
            {pages.moreError && (
                <p role="alert" className="text-center text-sm text-fi-loss">
                    {pages.moreError.message || 'Couldn’t load more news.'}
                </p>
            )}
            {pages.more && (
                <Button className="self-center" disabled={pages.loadingMore} onClick={pages.showMore}>
                    {pages.loadingMore ? 'Loading…' : 'Show more'}
                </Button>
            )}
            <p className="text-sm text-fi-muted">Headlines open on the site that wrote them. FIFA-IQ doesn’t copy articles.</p>
        </div>
    )
}

export default NewsList
