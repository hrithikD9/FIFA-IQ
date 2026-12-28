import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Search, X } from 'lucide-react'
import GoatHero from '../components/legends/GoatHero'
import LegendCard from '../components/legends/LegendCard'
import PageTour from '../components/tour/PageTour'
import { Button, EmptyState, ErrorState, Skeleton } from '../components/football/ui'
import { useApi } from '../hooks/useApi'
import { fetchLegend, fetchLegends } from '../services/publicApi'
import { GOAT_ID } from '../utils/legends'
import { usePageTitle } from '../hooks/usePageTitle'

const FILTERS = ['q', 'era', 'continent', 'nation', 'position']
const SEARCH_DELAY_MS = 300

/** A wrapping row of single-choice chips ("All" first). */
const Chips = ({ label, options, value, onChange }) => (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
        {[{ value: '', label: 'All' }, ...options].map((opt) => {
            const active = opt.value === value
            return (
                <button
                    key={opt.value || 'all'}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => onChange(opt.value)}
                    className={`min-h-11 rounded-full border px-4 text-sm font-medium transition-colors ${
                        active
                            ? 'border-fi-accent bg-fi-accent text-fi-on-accent'
                            : 'border-fi-border bg-fi-surface text-fi-muted hover:border-fi-accent/50 hover:text-fi-text'
                    }`}
                >
                    {opt.label}
                </button>
            )
        })}
    </div>
)

const FilterRow = ({ title, children, ...rest }) => (
    <div className="grid gap-2 sm:grid-cols-[96px_1fr] sm:items-start" {...rest}>
        <p className="pt-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-fi-muted">{title}</p>
        {children}
    </div>
)

/** The Hall of Fame list: page 1 for the current filters, then each "See more" adds the next 12. */
function useLegendPages(filters) {
    const key = JSON.stringify(filters)
    const first = useApi(key, (signal) => fetchLegends(filters, 1, signal))
    const [more, setMore] = useState({ key: null, pages: [], loading: false, error: null })
    const pages = more.key === key ? more.pages : []
    const last = pages.at(-1) ?? first.data
    const current = useRef(key)
    useEffect(() => {
        current.current = key
    }, [key])

    const loadMore = async () => {
        if (!last?.has_more) return
        setMore((m) => ({ key, pages: m.key === key ? m.pages : [], loading: true, error: null }))
        try {
            const body = await fetchLegends(filters, last.page + 1)
            if (current.current === key) setMore((m) => ({ key, pages: [...(m.key === key ? m.pages : []), body], loading: false, error: null }))
        } catch (error) {
            if (current.current === key) setMore((m) => ({ ...m, loading: false, error }))
        }
    }

    return {
        items: [...(first.data?.items ?? []), ...pages.flatMap((p) => p.items)],
        total: first.data?.total ?? 0,
        filterValues: first.data?.filters ?? null,
        hasMore: Boolean(last?.has_more),
        loading: first.loading,
        error: first.error,
        reload: first.reload,
        loadingMore: more.key === key && more.loading,
        moreError: more.key === key ? more.error : null,
        loadMore,
    }
}

const Legends = () => {
    usePageTitle('GOAT and Legends')
    const [params, setParams] = useSearchParams()
    const filters = useMemo(() => Object.fromEntries(FILTERS.map((k) => [k, params.get(k) ?? ''])), [params])
    const [query, setQuery] = useState(filters.q)
    const [shownQ, setShownQ] = useState(filters.q)
    const typing = useRef(null)
    const filtering = FILTERS.some((k) => filters[k])

    const setFilter = (name, value) =>
        setParams(
            (prev) => {
                const next = new URLSearchParams(prev)
                if (value) next.set(name, value)
                else next.delete(name)
                if (name === 'continent') next.delete('nation') // the nation list depends on the region
                return next
            },
            { replace: name === 'q' },
        )

    // The box follows the address bar (back and forward), and searches as you type after a short pause.
    if (filters.q !== shownQ) {
        setShownQ(filters.q)
        if (query.trim() !== filters.q) setQuery(filters.q)
    }
    useEffect(() => () => clearTimeout(typing.current), [])
    const search = (text) => {
        setQuery(text)
        clearTimeout(typing.current)
        typing.current = setTimeout(() => setFilter('q', text.trim()), text ? SEARCH_DELAY_MS : 0)
    }

    const goat = useApi(filtering ? null : `legend:${GOAT_ID}`, (signal) => fetchLegend(GOAT_ID, signal))
    const list = useLegendPages(filters)
    const values = list.filterValues

    const nations = (values?.nations ?? []).filter((n) => !filters.continent || n.continent === filters.continent)
    const clearAll = () => {
        clearTimeout(typing.current)
        setQuery('')
        setParams(new URLSearchParams())
    }

    return (
        <div className="flex flex-col gap-6">
            <PageTour id="legends" ready={!list.loading && !list.error} />
            <header className="flex flex-col gap-5">
                <div className="max-w-2xl">
                    <h1 className="font-display text-4xl font-bold text-fi-strong sm:text-[44px]">GOAT and Legends</h1>
                    <p className="mt-2 text-[15px] leading-relaxed text-fi-muted">
                        Lionel Messi and more than a hundred other legends of the men&apos;s game. Facts from Wikidata, text from Wikipedia and freely licensed photos from Wikimedia Commons, each credited.
                    </p>
                </div>
                <form role="search" data-tour="legends-search" onSubmit={(e) => e.preventDefault()} className="relative max-w-2xl">
                    <label htmlFor="legend-search" className="sr-only">
                        Search legends by name, nation or club
                    </label>
                    <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-fi-muted" aria-hidden="true" />
                    <input
                        id="legend-search"
                        type="search"
                        value={query}
                        onChange={(e) => search(e.target.value)}
                        placeholder="Name, nation or club"
                        maxLength={80}
                        autoComplete="off"
                        className="min-h-14 w-full rounded-xl border border-fi-border bg-fi-inset pr-12 pl-12 text-base text-fi-strong placeholder:text-fi-muted focus:border-fi-accent focus:outline-none [&::-webkit-search-cancel-button]:hidden"
                    />
                    {query && (
                        <button
                            type="button"
                            onClick={() => search('')}
                            aria-label="Clear search"
                            className="absolute top-1/2 right-2 grid size-11 -translate-y-1/2 place-items-center rounded-lg text-fi-muted hover:text-fi-strong"
                        >
                            <X className="size-4" aria-hidden="true" />
                        </button>
                    )}
                </form>
            </header>

            {!filtering &&
                (goat.error ? null : goat.data ? <GoatHero legend={goat.data} /> : <Skeleton className="h-[560px]" />)}

            <section aria-labelledby="hall-of-fame" className="flex flex-col gap-5">
                <div className="flex flex-wrap items-end justify-between gap-3">
                    <h2 id="hall-of-fame" className="font-display text-2xl font-bold text-fi-strong">
                        {filtering ? 'Legends found' : 'Hall of Fame'}
                    </h2>
                    {filtering && (
                        <button type="button" onClick={clearAll} className="min-h-11 text-sm font-semibold text-fi-accent-light hover:underline">
                            Clear search and filters
                        </button>
                    )}
                </div>

                {values && (
                    <div className="flex flex-col gap-3 rounded-2xl border border-fi-border bg-fi-surface p-4">
                        <FilterRow title="Era" data-tour="legends-filters">
                            <Chips
                                label="Era"
                                value={filters.era}
                                onChange={(v) => setFilter('era', v)}
                                options={values.decades.map((d) => ({ value: String(d), label: `${d}s` }))}
                            />
                        </FilterRow>
                        <FilterRow title="Region">
                            <div className="flex flex-col gap-2">
                                <Chips
                                    label="Region"
                                    value={filters.continent}
                                    onChange={(v) => setFilter('continent', v)}
                                    options={values.continents.map((c) => ({ value: c, label: c }))}
                                />
                                <label className="flex items-center gap-2 text-sm text-fi-muted">
                                    <span>Nation</span>
                                    <select
                                        value={filters.nation}
                                        onChange={(e) => setFilter('nation', e.target.value)}
                                        className="min-h-11 max-w-full min-w-0 flex-1 rounded-xl border border-fi-border bg-fi-inset px-3 text-base text-fi-strong focus:border-fi-accent focus:outline-none sm:max-w-xs"
                                    >
                                        <option value="">All nations</option>
                                        {nations.map((n) => (
                                            <option key={n.name} value={n.code ?? n.name}>
                                                {n.name}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                            </div>
                        </FilterRow>
                        <FilterRow title="Position">
                            <Chips
                                label="Position"
                                value={filters.position}
                                onChange={(v) => setFilter('position', v)}
                                options={values.positions.map((p) => ({ value: p, label: p }))}
                            />
                        </FilterRow>
                    </div>
                )}

                {list.error ? (
                    <ErrorState error={list.error} onRetry={list.reload} title="Couldn't load the legends" />
                ) : list.loading && list.items.length === 0 ? (
                    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5" aria-hidden="true">
                        {Array.from({ length: 10 }, (_, i) => (
                            <li key={i}>
                                <Skeleton className="aspect-[4/6]" />
                            </li>
                        ))}
                    </ul>
                ) : list.items.length === 0 ? (
                    <EmptyState title="No legends match">Try another name, or clear the search and filters.</EmptyState>
                ) : (
                    <>
                        <p className="text-sm text-fi-muted" aria-live="polite">
                            Showing {list.items.length} of {list.total} {list.total === 1 ? 'legend' : 'legends'}
                        </p>
                        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
                            {list.items.map((legend) => (
                                <LegendCard key={legend.id} legend={legend} />
                            ))}
                        </ul>
                        {list.moreError && <p className="text-center text-sm text-fi-loss">{list.moreError.message || "Couldn't load more legends."}</p>}
                        {list.hasMore && (
                            <Button onClick={list.loadMore} disabled={list.loadingMore} className="self-center">
                                {list.loadingMore ? 'Loading…' : 'See more'}
                            </Button>
                        )}
                    </>
                )}
            </section>

            <p className="text-xs leading-relaxed text-fi-muted">
                Facts from{' '}
                <a href="https://www.wikidata.org/" target="_blank" rel="noreferrer" className="underline hover:text-fi-text">
                    Wikidata
                </a>{' '}
                (CC0). Biographies from Wikipedia (CC BY-SA), linked on each. Photos from Wikimedia Commons under free licences, each with
                its author and licence. Team honours are listed only where each one has been checked against a source.
            </p>
        </div>
    )
}

export default Legends
