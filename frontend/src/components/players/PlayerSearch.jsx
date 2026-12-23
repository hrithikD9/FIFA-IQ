import React, { useEffect, useId, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Loader2, Search, X } from 'lucide-react'
import { CrestBadge, Nation, PlayerAvatar } from '../football/ui'
import { useApi } from '../../hooks/useApi'
import { usePlayerPhotos } from '../../hooks/usePlayerPhotos'
import { searchPlayers } from '../../services/footballApi'
import { playerPath } from '../../utils/football'

const DEBOUNCE_MS = 250
const MIN_CHARS = 2

const POSITION = { GK: 'Goalkeeper', DEF: 'Defender', MID: 'Midfielder', ATT: 'Forward' }

function useDebounced(value, ms) {
    const [debounced, setDebounced] = useState(value)
    useEffect(() => {
        const id = setTimeout(() => setDebounced(value), ms)
        return () => clearTimeout(id)
    }, [value, ms])
    return debounced
}

/** Where a player's page lives: their club gives the page its context (league, fixtures). */
const pathForPlayer = (p) => playerPath(p.id, p.club?.id)

/**
 * Search any club or national-team player by name.
 * `onSelect(player)` defaults to opening the player's page (current season).
 */
const PlayerSearch = ({ onSelect, placeholder = 'Search any player, e.g. Yamal, Mbappé, Kane…', autoFocus = false, size = 'lg', className = '' }) => {
    const navigate = useNavigate()
    const listId = useId()
    const [text, setText] = useState('')
    const [open, setOpen] = useState(false)
    const [active, setActive] = useState(0)
    const q = useDebounced(text.trim(), DEBOUNCE_MS)
    const enabled = q.length >= MIN_CHARS
    const { data, error, loading } = useApi(enabled ? `player-search:${q.toLowerCase()}` : null, (signal) => searchPlayers(q, 8, signal))
    const results = enabled ? (data?.players ?? []) : []
    const photos = usePlayerPhotos(results.map((p) => ({ ...p, team: p.club?.name ?? p.national_team?.name })))
    const typing = text.trim() !== q
    const showList = open && text.trim().length >= MIN_CHARS

    const choose = (p) => {
        setOpen(false)
        setText('')
        if (onSelect) onSelect({ ...p, photo_url: photos[p.id] ?? null })
        else navigate(pathForPlayer(p))
    }

    const onKeyDown = (e) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault()
            setOpen(true)
            setActive((i) => Math.min(i + 1, results.length - 1))
        } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setActive((i) => Math.max(i - 1, 0))
        } else if (e.key === 'Enter' && showList && results[active]) {
            e.preventDefault()
            choose(results[active])
        } else if (e.key === 'Escape' && showList) {
            e.preventDefault() // close the list, not a dialog around it
            setOpen(false)
        }
    }

    const big = size === 'lg'
    return (
        <div className={`relative ${className}`} data-tour="player-search">
            <div className="relative">
                <Search
                    className={`pointer-events-none absolute top-1/2 -translate-y-1/2 text-fi-muted ${big ? 'left-4 size-5' : 'left-3 size-4'}`}
                    aria-hidden="true"
                />
                <input
                    type="search"
                    role="combobox"
                    aria-label="Search players"
                    aria-expanded={showList}
                    aria-controls={listId}
                    aria-autocomplete="list"
                    aria-activedescendant={showList && results[active] ? `${listId}-${active}` : undefined}
                    autoComplete="off"
                    autoFocus={autoFocus}
                    value={text}
                    placeholder={placeholder}
                    onChange={(e) => {
                        setText(e.target.value)
                        setActive(0)
                        setOpen(true)
                    }}
                    onFocus={() => setOpen(true)}
                    onBlur={() => setOpen(false)}
                    onKeyDown={onKeyDown}
                    className={`w-full rounded-xl border border-fi-border bg-fi-inset text-fi-strong placeholder:text-fi-muted focus:border-fi-accent focus:outline-none [&::-webkit-search-cancel-button]:hidden ${
                        big ? 'min-h-14 pr-12 pl-12 text-base' : 'min-h-11 pr-10 pl-9 text-sm'
                    }`}
                />
                {(loading || typing) && enabled ? (
                    <Loader2 className="absolute top-1/2 right-4 size-4 -translate-y-1/2 animate-spin text-fi-muted" aria-hidden="true" />
                ) : (
                    text && (
                        <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => setText('')}
                            aria-label="Clear search"
                            className="absolute top-1/2 right-3 grid size-7 -translate-y-1/2 place-items-center rounded-lg text-fi-muted hover:text-fi-strong"
                        >
                            <X className="size-4" aria-hidden="true" />
                        </button>
                    )
                )}
            </div>

            {showList && (
                <ul
                    id={listId}
                    role="listbox"
                    aria-label="Players"
                    className="absolute inset-x-0 top-full z-40 mt-2 max-h-[420px] overflow-y-auto rounded-xl border border-fi-border bg-fi-surface p-1.5 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.8)]"
                >
                    {results.map((p, i) => (
                        <li
                            key={p.id}
                            id={`${listId}-${i}`}
                            role="option"
                            aria-selected={i === active}
                            onMouseDown={(e) => e.preventDefault()}
                            onMouseEnter={() => setActive(i)}
                            onClick={() => choose(p)}
                            className={`flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 ${i === active ? 'bg-fi-nav' : ''}`}
                        >
                            <PlayerAvatar name={p.name} photoUrl={photos[p.id]} size="sm" />
                            <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-semibold text-fi-strong">{p.name}</span>
                                <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-fi-muted">
                                    {p.nationality && <Nation name={p.nationality} />}
                                    {POSITION[p.position_group] && <span>{POSITION[p.position_group]}</span>}
                                </span>
                            </span>
                            {(p.club ?? p.national_team) && (
                                <span className="flex max-w-[40%] shrink-0 items-center gap-2 text-xs text-fi-text">
                                    <span className="truncate max-sm:hidden">{(p.club ?? p.national_team).short_name}</span>
                                    <CrestBadge team={p.club ?? p.national_team} size="xs" />
                                </span>
                            )}
                        </li>
                    ))}
                    {!results.length && (
                        <li className="px-3 py-4 text-sm text-fi-muted" role="presentation">
                            {error
                                ? 'Player search is unavailable right now. Please try again shortly.'
                                : loading || typing
                                  ? 'Searching…'
                                  : `No players found for “${text.trim()}”.`}
                        </li>
                    )}
                </ul>
            )}
        </div>
    )
}

export default PlayerSearch
