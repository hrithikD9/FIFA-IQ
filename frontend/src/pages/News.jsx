import React, { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { TrendingUp } from 'lucide-react'
import { Card, EmptyState, ErrorState, Segmented, Skeleton } from '../components/football/ui'
import NewsList from '../components/news/NewsList'
import { TOPICS } from '../components/news/topics'
import { useAuth } from '../context/useAuth'
import { useNewsPages } from '../hooks/useNewsPages'
import { usePageTitle } from '../hooks/usePageTitle'
import { fetchNews } from '../services/publicApi'
import NotFound from './NotFound'

const SHOW = [
    { value: 'all', label: 'All' },
    { value: 'club', label: 'Your club' },
    { value: 'transfers', label: 'Transfers' },
    { value: 'matches', label: 'Matches' },
    { value: 'injuries', label: 'Injuries' },
]
const EMPTY = { all: 'No football news right now', transfers: 'No transfer news right now', matches: 'No match news right now', injuries: 'No injury news right now' }

const Trending = ({ names }) => (
    <Card role="region" aria-labelledby="trending" className="rounded-[20px] p-[22px]">
        <h2 id="trending" className="flex items-center gap-2.5 font-display text-xl font-bold text-fi-strong">
            <TrendingUp className="size-5 text-fi-accent-light" aria-hidden="true" /> Trending now
        </h2>
        <p className="mt-1.5 text-sm text-fi-muted">Names in the most headlines of the last 24 hours</p>
        <ol className="mt-3">
            {names.map(({ name, headlines, topic }, i) => (
                <li key={name} className="flex items-center gap-4 border-t border-fi-border py-3 last:pb-0">
                    <span aria-hidden="true" className="w-5 shrink-0 font-display text-xl font-bold text-fi-muted">
                        {i + 1}
                    </span>
                    <span className="min-w-0">
                        <span className="block font-semibold break-words text-fi-strong">{name}</span>
                        <span className="block text-sm text-fi-muted">{[`in ${headlines} headlines`, topic === 'match' ? 'Matches' : TOPICS[topic]].filter(Boolean).join(' · ')}</span>
                    </span>
                </li>
            ))}
        </ol>
    </Card>
)

/** Football headlines, open to everyone. While News is switched off, this page doesn't exist. */
const News = () => {
    usePageTitle('News')
    const own = useAuth().user?.favoriteClub?.id
    const [params, setParams] = useSearchParams()
    const show = SHOW.some((s) => s.value === params.get('show')) ? params.get('show') : 'all'
    const pages = useNewsPages(`news:${show}:${own ?? ''}`, (page, signal) => fetchNews(show, own, page, signal))
    // The same with every filter: they stay while another one loads.
    const [known, setKnown] = useState(null)
    if (pages.first && pages.first !== known) setKnown(pages.first)
    const { club, trending } = known ?? {}

    if (pages.error?.status === 404) return <NotFound />
    // Without a favourite club it is the featured one, with its name. It is known with the first answer.
    const filters = SHOW.filter((s) => s.value !== 'club' || own || club).map((s) => (s.value === 'club' && club && !club.yours ? { ...s, label: club.name } : s))
    return (
        <div className="flex flex-col gap-6">
            <h1 className="font-display text-4xl font-bold text-fi-strong">News</h1>
            <Segmented options={filters} value={show} onChange={(value) => setParams(value === 'all' ? {} : { show: value }, { replace: true })} label="Show" className="self-start" />
            <div className={`grid items-start gap-8 ${trending?.length ? 'lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-10' : ''}`}>
                {pages.error ? (
                    <ErrorState title="Couldn’t load the news" error={pages.error} onRetry={pages.reload} />
                ) : !pages.first ? (
                    <Skeleton className="h-96" />
                ) : pages.items.length ? (
                    <NewsList pages={pages} club={club} />
                ) : (
                    <EmptyState title={EMPTY[show] ?? `No news about ${club?.name ?? 'your club'} right now`}>Please look again later. Headlines stay here for up to seven days.</EmptyState>
                )}
                {trending?.length > 0 && <Trending names={trending} />}
            </div>
        </div>
    )
}

export default News
