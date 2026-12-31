import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRightLeft, Bell, CircleDot, MessageSquare, SquarePlus } from 'lucide-react'
import { useAuth } from '../../context/useAuth'
import { useApi } from '../../hooks/useApi'
import { useInView } from '../../hooks/useInView'
import { useNewsOn } from '../../hooks/useNewsOn'
import { useNow } from '../../hooks/useNow'
import { useReducedMotion } from '../../hooks/useReducedMotion'
import { fetchHomeNews } from '../../services/publicApi'
import { timeAgo } from '../../utils/football'
import { Button, Skeleton } from '../football/ui'
import Tile from './Tile'

const headline = (now) => (item) => ({ title: item.title, by: `${item.source} · ${timeAgo(item.at, now)}`, url: item.url })
const room = (item) => ({ title: `${item.messages.toLocaleString()} message${item.messages === 1 ? '' : 's'} in ${item.name} today`, by: 'Community', to: `/community/${item.room}` })

const tilesOf = ({ match, transfers, injuries, club, community }, now) =>
    [
        { title: 'Match talk', icon: CircleDot, items: match.map(headline(now)), big: true },
        { title: 'Transfers', icon: ArrowRightLeft, items: transfers.map(headline(now)) },
        { title: club?.yours ? 'Your club' : club?.name, icon: Bell, items: (club?.items ?? []).map(headline(now)) },
        { title: 'Injuries', icon: SquarePlus, items: injuries.map(headline(now)) },
        { title: 'Community', icon: MessageSquare, items: community.map(room) },
    ].filter((tile) => tile.items.length)

const AllNews = ({ className }) => (
    <Link to="/news" className={`${className} min-h-11 items-center font-semibold text-fi-link hover:text-fi-accent-light`}>
        All news
    </Link>
)

const Section = () => {
    const club = useAuth().user?.favoriteClub?.id
    const [place, near] = useInView('600px')
    const { data, error } = useApi(near ? `home-news:${club ?? ''}` : null, (signal) => fetchHomeNews(club, signal))
    const now = useNow()
    const still = useReducedMotion()
    const [paused, setPaused] = useState(false)

    if (error) return null
    if (!data) return <div ref={place}><Skeleton className="h-[760px] @4xl:h-[490px]" /></div>
    const tiles = tilesOf(data, now)
    if (!tiles.length) return null

    const turns = !still && !paused
    const [big, small] = [tiles.filter((t) => t.big), tiles.filter((t) => !t.big)]
    const show = (tile) => <Tile key={tile.title} {...tile} turns={turns} place={tiles.indexOf(tile)} />
    return (
        <section aria-labelledby="in-the-news" className="flex flex-col gap-5">
            <div className="flex items-end justify-between gap-3">
                <div>
                    <h2 id="in-the-news" className="font-display text-3xl font-bold text-fi-strong sm:text-4xl">
                        In the news
                    </h2>
                    <p className="mt-2 hidden text-fi-muted @4xl:block">What football is talking about, from the last seven days</p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                    {!still && tiles.some((t) => t.items.length > 1) && <Button aria-label={`${paused ? 'Play' : 'Pause'} the headlines`} onClick={() => setPaused(!paused)}>{paused ? 'Play' : 'Pause'}</Button>}
                    <AllNews className="hidden @4xl:inline-flex" />
                </div>
            </div>
            <div className={`grid gap-3 @4xl:gap-4 ${big.length && small.length ? '@4xl:grid-cols-[minmax(0,1.35fr)_minmax(0,2fr)]' : ''}`}>
                {big.map(show)}
                {small.length > 0 && <div className="grid auto-rows-fr grid-cols-2 gap-3 @4xl:gap-4">{small.map(show)}</div>}
            </div>
            <AllNews className="inline-flex self-center @4xl:hidden" />
        </section>
    )
}

/** "In the news" on the homepage: tiles that turn through their headlines. Nothing while News is off, or without news. It loads when the reader comes near. */
const InTheNews = () => (useNewsOn() ? <Section /> : null)

export default InTheNews
