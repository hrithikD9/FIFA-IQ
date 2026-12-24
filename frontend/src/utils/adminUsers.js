// Admin users table: search, sort and paging (pure, so they are easy to test).

export const USERS_PAGE_SIZE = 25

export const PROVIDER_LABELS = { email: 'Email', google: 'Google' }

export const ROLE_LABELS = { admin: 'Admin', moderator: 'Moderator', user: 'User' }

export const providerLabel = (provider) => (provider ? (PROVIDER_LABELS[provider] ?? provider) : '—')

// Columns that can be sorted; `first` is the direction of the first click.
export const USER_COLUMNS = [
    { key: 'name', label: 'User', first: 'asc', value: (u) => (u.full_name || u.email || '').toLowerCase() },
    { key: 'role', label: 'Role', first: 'asc', value: (u) => u.role },
    { key: 'provider', label: 'Provider', first: 'asc', value: (u) => providerLabel(u.provider).toLowerCase() },
    { key: 'joined', label: 'Joined', first: 'desc', value: (u) => u.created_at && Date.parse(u.created_at) },
    { key: 'last_sign_in', label: 'Last sign-in', first: 'desc', value: (u) => u.last_sign_in_at && Date.parse(u.last_sign_in_at) },
    { key: 'predictions', label: 'Predictions', first: 'desc', numeric: true, value: (u) => u.prediction_count ?? 0 },
]

export const DEFAULT_USER_SORT = { key: 'joined', dir: 'desc' }

export const searchUsers = (users, query) => {
    const q = query.trim().toLowerCase()
    if (!q) return users
    return users.filter((u) => `${u.full_name ?? ''} ${u.email ?? ''}`.toLowerCase().includes(q))
}

/** Stable sort; missing values (never signed in, no name) always go last. */
export const sortUsers = (users, { key, dir }) => {
    const column = USER_COLUMNS.find((c) => c.key === key) ?? USER_COLUMNS[0]
    const sign = dir === 'asc' ? 1 : -1
    return users
        .map((u, i) => ({ u, i, v: column.value(u) }))
        .sort((a, b) => {
            const aMissing = a.v === null || a.v === undefined || a.v === '' || Number.isNaN(a.v)
            const bMissing = b.v === null || b.v === undefined || b.v === '' || Number.isNaN(b.v)
            if (aMissing || bMissing) return aMissing === bMissing ? a.i - b.i : aMissing ? 1 : -1
            if (a.v < b.v) return -sign
            if (a.v > b.v) return sign
            return a.i - b.i
        })
        .map((x) => x.u)
}

/** Next sort after clicking a column header. */
export const nextSort = (sort, key) => {
    if (sort.key === key) return { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' }
    return { key, dir: USER_COLUMNS.find((c) => c.key === key)?.first ?? 'asc' }
}

/** One page of rows, the clamped page number and the page count. */
export const pageOf = (rows, page, size = USERS_PAGE_SIZE) => {
    const pages = Math.max(1, Math.ceil(rows.length / size))
    const current = Math.min(Math.max(1, page), pages)
    return { rows: rows.slice((current - 1) * size, current * size), page: current, pages, from: rows.length ? (current - 1) * size + 1 : 0, to: Math.min(current * size, rows.length) }
}
