import React, { useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { Button, EmptyState, Pill, PlayerAvatar, Segmented } from '../football/ui'
import { SearchBox } from '../onboarding/WizardSteps'
import LocalTime from './LocalTime'
import { DEFAULT_USER_SORT, USER_COLUMNS, nextSort, pageOf, providerLabel, searchUsers, sortUsers } from '../../utils/adminUsers'

const USER_FILTERS = [
    { value: 'all', label: 'All' },
    { value: 'admins', label: 'Admins' },
    { value: 'active', label: 'Active 7d' },
]

const thClass = 'px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-fi-muted'
const tdClass = 'px-4 py-3'

const SortHeader = ({ column, sort, onSort }) => {
    const active = sort.key === column.key
    const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown
    return (
        <th
            scope="col"
            aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
            className={`${thClass} ${column.numeric ? 'text-right' : 'text-left'}`}
        >
            <button
                type="button"
                onClick={() => onSort(column.key)}
                className={`inline-flex min-h-8 items-center gap-1 rounded-md uppercase tracking-wider hover:text-fi-text ${
                    active ? 'text-fi-text' : ''
                } ${column.numeric ? 'flex-row-reverse' : ''}`}
            >
                {column.label}
                <Icon className={`size-3.5 ${active ? '' : 'opacity-60'}`} aria-hidden="true" />
            </button>
        </th>
    )
}

/** Search, filter, sort and page the registered users (25 a page). */
const UsersTable = ({ users }) => {
    const [filter, setFilter] = useState('all')
    const [query, setQuery] = useState('')
    const [sort, setSort] = useState(DEFAULT_USER_SORT)
    const [page, setPage] = useState(1)
    const [weekAgo] = useState(() => Date.now() - 7 * 86_400_000)

    const filtered = searchUsers(users, query).filter((u) =>
        filter === 'admins' ? u.is_admin : filter === 'active' ? u.last_sign_in_at && new Date(u.last_sign_in_at) >= weekAgo : true,
    )
    const shown = pageOf(sortUsers(filtered, sort), page)
    const reset = (fn) => (value) => {
        fn(value)
        setPage(1)
    }

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-4">
                <div className="w-full sm:w-72">
                    <SearchBox value={query} onChange={reset(setQuery)} placeholder="Search name or email" />
                </div>
                <Segmented options={USER_FILTERS} value={filter} onChange={reset(setFilter)} label="User filter" />
            </div>
            {filtered.length === 0 ? (
                <EmptyState title={query ? `No users match “${query.trim()}”` : 'No users match this filter'} />
            ) : (
                <>
                    <div className="overflow-x-auto rounded-xl border border-fi-border/70">
                        <table className="w-full min-w-[760px] text-sm">
                            <caption className="sr-only">Registered users, sorted by {USER_COLUMNS.find((c) => c.key === sort.key)?.label}</caption>
                            <thead className="bg-fi-inset">
                                <tr>
                                    {USER_COLUMNS.map((c) => (
                                        <SortHeader key={c.key} column={c} sort={sort} onSort={(key) => reset(setSort)(nextSort(sort, key))} />
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {shown.rows.map((u) => (
                                    <tr key={u.id} className="border-t border-fi-border/50">
                                        <th scope="row" className={`${tdClass} text-left font-normal`}>
                                            <div className="flex items-center gap-3">
                                                <PlayerAvatar name={u.full_name || u.email} photoUrl={u.avatar_url} size="xs" />
                                                <div className="min-w-0">
                                                    <p className="truncate font-semibold text-fi-strong" title={u.full_name || undefined}>{u.full_name || '—'}</p>
                                                    <p className="truncate text-xs text-fi-muted" title={u.email}>{u.email}</p>
                                                </div>
                                            </div>
                                        </th>
                                        <td className={tdClass}>
                                            <Pill tone={u.is_admin ? 'accent' : 'neutral'}>{u.is_admin ? 'Admin' : 'User'}</Pill>
                                        </td>
                                        <td className={`${tdClass} text-fi-text`}>{providerLabel(u.provider)}</td>
                                        <td className={`${tdClass} whitespace-nowrap text-fi-text`}>
                                            <LocalTime iso={u.created_at} dateOnly />
                                        </td>
                                        <td className={`${tdClass} whitespace-nowrap text-fi-text`}>
                                            <LocalTime iso={u.last_sign_in_at} fallback="Never" />
                                        </td>
                                        <td className={`${tdClass} text-right font-semibold tabular-nums text-fi-strong`}>
                                            {(u.prediction_count ?? 0).toLocaleString()}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <nav aria-label="Users pages" className="flex flex-wrap items-center justify-between gap-4">
                        <p className="text-sm text-fi-muted tabular-nums" aria-live="polite">
                            Showing {shown.from}–{shown.to} of {filtered.length.toLocaleString()}
                        </p>
                        <div className="flex gap-2">
                            <Button onClick={() => setPage(shown.page - 1)} disabled={shown.page <= 1}>
                                <ChevronLeft className="size-4" aria-hidden="true" /> Previous
                            </Button>
                            <Button onClick={() => setPage(shown.page + 1)} disabled={shown.page >= shown.pages}>
                                Next <ChevronRight className="size-4" aria-hidden="true" />
                            </Button>
                        </div>
                    </nav>
                </>
            )}
        </div>
    )
}

export default UsersTable
