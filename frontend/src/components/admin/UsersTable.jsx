import React, { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { Button, EmptyState, Pill, PlayerAvatar, Segmented } from '../football/ui'
import { SearchBox } from '../onboarding/WizardSteps'
import { useConfirm } from '../useConfirm'
import LocalTime from './LocalTime'
import { setModerator } from '../../services/dashboardApi'
import { SMALL_BUTTON, commentError } from '../../utils/comments'
import { DEFAULT_USER_SORT, ROLE_LABELS, USER_COLUMNS, nextSort, pageOf, providerLabel, searchUsers, sortUsers } from '../../utils/adminUsers'

const USER_FILTERS = [
    { value: 'all', label: 'All' },
    { value: 'admins', label: 'Admins' },
    { value: 'moderators', label: 'Moderators' },
    { value: 'active', label: 'Active 7d' },
]

const ROLE_TONES = { admin: 'accent', moderator: 'opp', user: 'neutral' }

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

/** The role, and for everyone but admins a button to change it. `onChange(on)` throws if the server refuses; the reason shows here. */
const RoleCell = ({ user: u, onChange }) => {
    const [busy, setBusy] = useState(false)
    const [failure, setFailure] = useState('')
    const make = u.role !== 'moderator'
    const who = u.full_name ? `${u.full_name} (${u.email})` : u.email

    const ask = useConfirm(() => {
        if (u.role === 'admin') return null
        return make
            ? { title: `Make ${who} a moderator?`, text: 'They can remove or keep reported comments and mute people.', action: 'Make moderator' }
            : { title: `Remove the moderator role from ${who}?`, text: 'They can’t moderate comments any more.', action: 'Remove moderator', danger: true }
    })

    const change = async () => {
        if (busy || !(await ask())) return
        setBusy(true)
        setFailure('')
        try {
            await onChange(make)
        } catch (error) {
            setFailure(commentError(error))
        } finally {
            setBusy(false)
        }
    }

    return (
        <>
            {/* Wraps where the table is short of room, so the last columns stay in view. */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Pill tone={ROLE_TONES[u.role]}>{ROLE_LABELS[u.role]}</Pill>
                {u.role !== 'admin' && (
                    // aria-disabled, not disabled: it keeps the focus while saving.
                    <Button
                        onClick={change}
                        aria-disabled={busy || undefined}
                        aria-label={`${make ? 'Make moderator' : 'Remove moderator'}: ${u.full_name || u.email}`}
                        className={SMALL_BUTTON}
                    >
                        {busy ? 'Saving…' : make ? 'Make moderator' : 'Remove moderator'}
                    </Button>
                )}
            </div>
            {failure && (
                <p role="alert" className="mt-1 max-w-64 text-xs text-fi-loss">
                    {failure}
                </p>
            )}
        </>
    )
}

/** Search, filter, sort and page the registered users (25 a page), and make or remove moderators. `onRoleChanged(row, role)` runs after each change. */
const UsersTable = ({ users: loaded, onRoleChanged }) => {
    const [filter, setFilter] = useState('all')
    const [query, setQuery] = useState('')
    const [sort, setSort] = useState(DEFAULT_USER_SORT)
    const [page, setPage] = useState(1)
    const [changed, setChanged] = useState(() => new Map()) // roles changed here, by loaded row; "Refresh" brings new rows
    const [message, setMessage] = useState('') // for screen readers
    const body = useRef(null)
    const users = loaded.map((u) => (changed.has(u) ? { ...u, role: changed.get(u) } : u))
    const [weekAgo] = useState(() => Date.now() - 7 * 86_400_000)

    const filtered = searchUsers(users, query).filter((u) =>
        filter === 'admins' ? u.role === 'admin' : filter === 'moderators' ? u.role === 'moderator' : filter === 'active' ? u.last_sign_in_at && new Date(u.last_sign_in_at) >= weekAgo : true,
    )
    const shown = pageOf(sortUsers(filtered, sort), page)
    const reset = (fn) => (value) => {
        fn(value)
        setPage(1)
    }

    // The row can leave the filter with the pressed button, and focus would be lost with it.
    useEffect(() => {
        if (changed.size && document.activeElement === document.body) body.current.focus()
    }, [changed])

    const changeRole = async (user, on) => {
        const { role } = await setModerator(user.id, on)
        const row = loaded.find((u) => u.id === user.id)
        setChanged((map) => new Map(map).set(row, role))
        setMessage(`${user.full_name || user.email} is ${role === 'moderator' ? 'now' : 'no longer'} a moderator.`)
        onRoleChanged?.(row, role)
    }

    return (
        <div ref={body} tabIndex={-1} className="flex flex-col gap-4">
            <p role="status" className="sr-only">
                {message}
            </p>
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
                                        <td className={`${tdClass} pr-0`}>
                                            <RoleCell user={u} onChange={(on) => changeRole(u, on)} />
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
