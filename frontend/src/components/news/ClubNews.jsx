import React from 'react'
import { useNewsPages } from '../../hooks/useNewsPages'
import { useNow } from '../../hooks/useNow'
import { fetchClubNews } from '../../services/publicApi'
import { timeAgo } from '../../utils/football'
import { Card, CrestBadge, EmptyState, ErrorState, Skeleton } from '../football/ui'
import NewTab from './NewTab'
import NewsList from './NewsList'
import { TOPICS } from './topics'

const Lead = ({ item, team }) => {
    const now = useNow()
    return (
        <Card className="rounded-[20px]">
            <NewTab to={item.url} className="group grid items-center gap-7 p-5 sm:px-7 sm:py-6 md:grid-cols-[minmax(0,1fr)_260px]">
                <span className="min-w-0">
                    {item.topic && <span className="mb-2 block text-sm font-semibold text-fi-accent-light">{TOPICS[item.topic]}</span>}
                    <span className="block font-display text-2xl leading-[1.25] font-bold break-words text-fi-strong group-hover:underline group-hover:underline-offset-4 sm:text-[28px]">{item.title}</span>
                    {item.summary && <span className="mt-2 block leading-[1.55] break-words text-fi-muted">{item.summary}</span>}
                    <span className="mt-3.5 block text-sm text-fi-muted">
                        {item.source} · {timeAgo(item.at, now)}
                    </span>
                </span>
                <span aria-hidden="true" className="hidden h-[170px] place-items-center rounded-2xl bg-fi-inset md:grid">
                    <CrestBadge team={team} size="xl" className="border-transparent!" />
                </span>
            </NewTab>
        </Card>
    )
}

/** The "News" tab on a club's page. */
const ClubNews = ({ team }) => {
    const pages = useNewsPages(`club-news:${team.id}`, (page, signal) => fetchClubNews(team.id, page, signal))
    const [lead, ...items] = pages.items

    if (pages.error) return <ErrorState title="Couldn’t load the news" error={pages.error} onRetry={pages.reload} />
    if (!pages.first) return <Skeleton className="h-64" />
    if (!lead) return <EmptyState title={`No news about ${team.short_name || team.name} right now`}>Headlines that name the club show up here for up to seven days.</EmptyState>
    return (
        <div className="flex flex-col gap-6">
            <Lead item={lead} team={team} />
            <NewsList pages={pages} items={items} />
        </div>
    )
}

export default ClubNews
