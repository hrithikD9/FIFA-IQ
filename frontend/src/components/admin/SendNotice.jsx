import React, { useEffect, useId, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { sendAnnouncement } from '../../services/dashboardApi'
import { searchUsers } from '../../utils/adminUsers'
import { commentError, commentLength, textLang } from '../../utils/comments'
import { squash } from '../../utils/profile'
import { Button, PlayerAvatar, Segmented } from '../football/ui'
import NoticeBox from '../notifications/NoticeBox'
import { SearchBox } from '../onboarding/WizardSteps'
import { useConfirm } from '../useConfirm'
import { Panel, PanelState } from './Panel'

// The same limits as the server's (backend/app/services/announcements.py).
const TITLE_MAX = 80
const MESSAGE_MAX = 500
const MATCHES = 5 // users shown for a search

const AUDIENCES = [
    { value: 'everyone', label: 'Everyone' },
    { value: 'moderators', label: 'Moderators' },
    { value: 'user', label: 'One user' },
]

const EMPTY = { audience: 'everyone', search: '', userId: null, title: '', message: '' }

const peopleText = (n) => `${n.toLocaleString()} ${n === 1 ? 'person' : 'people'}`
const nameOf = (u) => (u.full_name ? `${u.full_name} (${u.email})` : u.email)

/** A label, a text field (`as`: "input" or "textarea") and its character counter. */
const Field = ({ as, label, value, length, max, onChange, className = '', ...rest }) => {
    const Tag = as
    const id = useId()
    const tooLong = length > max
    return (
        <div className="flex flex-col gap-2">
            <label htmlFor={id} className="text-[13px] text-fi-muted">
                {label}
            </label>
            <Tag
                {...rest}
                id={id}
                lang={textLang(value)}
                value={value}
                aria-invalid={tooLong}
                aria-describedby={`${id}-count`}
                onChange={(e) => onChange(e.target.value)}
                className={`w-full rounded-xl border bg-fi-inset px-4 text-sm text-fi-strong placeholder:text-fi-muted focus:outline-none ${
                    tooLong ? 'border-fi-loss focus:border-fi-loss' : 'border-fi-border focus:border-fi-accent'
                } ${className}`}
            />
            <p className={`flex justify-end gap-2 text-xs tabular-nums ${tooLong ? 'text-fi-loss' : 'text-fi-muted'}`}>
                {tooLong && <span role="alert">At most {max} characters.</span>}
                <span id={`${id}-count`}>
                    {length}/{max}
                </span>
            </p>
        </div>
    )
}

/** Search by name or email, then choose one. A new search lets go of the choice, so nobody is chosen out of sight. */
const PickUser = ({ users, search, userId, onSearch, onPick }) => {
    const found = search.trim() ? searchUsers(users, search) : []
    return (
        <div className="flex flex-col gap-2">
            <SearchBox value={search} onChange={onSearch} placeholder="Search name or email" />
            <p role="status" className="text-xs text-fi-muted">
                {!search.trim()
                    ? 'Search for the person, then choose them.'
                    : !found.length
                      ? `No users match “${search.trim()}”`
                      : found.length > MATCHES && `Showing ${MATCHES} of ${found.length}. Type more to find the right one.`}
            </p>
            {found.length > 0 && (
                <div role="radiogroup" aria-label="Send to" className="flex flex-col gap-2">
                    {found.slice(0, MATCHES).map((u) => (
                        <button
                            key={u.id}
                            type="button"
                            role="radio"
                            aria-checked={u.id === userId}
                            onClick={() => onPick(u.id)}
                            className={`flex min-h-12 items-center gap-3 rounded-xl border px-3 py-2 text-left transition-colors ${
                                u.id === userId ? 'border-fi-accent bg-fi-accent/10' : 'border-fi-border bg-fi-inset hover:border-fi-accent/40'
                            }`}
                        >
                            <PlayerAvatar name={u.full_name || u.email} photoUrl={u.avatar_url} size="xs" />
                            <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-semibold text-fi-strong">{u.full_name || '—'}</span>
                                <span className="block truncate text-xs text-fi-muted">{u.email}</span>
                            </span>
                            {u.id === userId && <Check className="size-4 shrink-0 text-fi-accent" aria-hidden="true" />}
                        </button>
                    ))}
                </div>
            )}
        </div>
    )
}

/**
 * Admin panel: write an announcement, look at it as people will see it, and send it. `query` is the useApi query of
 * the users; `roles` has the roles changed since it was loaded, by user row. `onSent` runs after each one.
 */
const SendNotice = ({ query, roles, onSent }) => {
    const [form, setForm] = useState(EMPTY)
    const [preview, setPreview] = useState(null) // the notice open in the box
    const [busy, setBusy] = useState(false)
    const [failure, setFailure] = useState('')
    const [sent, setSent] = useState('')
    const result = useRef(null)

    const { audience, search, userId } = form
    const users = query.data?.users ?? []
    const group = audience === 'moderators' ? users.filter((u) => (roles?.get(u) ?? u.role) !== 'user') : users
    const person = audience === 'user' ? users.find((u) => u.id === userId) : null

    // As the server tidies them, so the counters and the preview are right.
    const title = squash(form.title)
    const message = form.message.trim().replace(/\n{3,}/g, '\n\n')
    const written = title && message && commentLength(title) <= TITLE_MAX && commentLength(message) <= MESSAGE_MAX
    const ready = Boolean(written && (audience === 'user' ? person : group.length))

    // The form is empty again and its button disabled, so the focus goes to what happened.
    useEffect(() => {
        if (sent) result.current.focus()
    }, [sent])

    const change = (changes) => {
        setForm((f) => ({ ...f, ...changes }))
        setFailure('')
        setSent('')
    }

    const ask = useConfirm(() => {
        const whom = { everyone: 'everyone', moderators: 'the moderators and admins' }[audience]
        return ready && { title: person ? `Send to ${nameOf(person)}?` : `Send to ${whom} (${peopleText(group.length)})?`, action: 'Send' }
    })

    const submit = async (e) => {
        e.preventDefault()
        if (busy || !(await ask())) return
        setBusy(true)
        setFailure('')
        setSent('')
        try {
            const done = await sendAnnouncement({ audience, title, message, ...(person && { user_id: person.id }) })
            setForm(EMPTY)
            setSent(done.already_sent ? 'Already sent in the last 10 minutes; nobody got it twice.' : `Sent to ${peopleText(done.people)}.`)
            onSent?.()
        } catch (error) {
            setFailure(commentError(error))
        } finally {
            setBusy(false)
        }
    }

    return (
        <Panel title="Send notice" subtitle="An announcement: a toast, a row in the bell and a message box">
            <form onSubmit={submit} noValidate className="flex max-w-2xl flex-col gap-4">
                <div className="flex flex-col items-start gap-2">
                    <Segmented options={AUDIENCES} value={audience} onChange={(value) => change({ audience: value })} label="Audience" />
                    <div className="w-full">
                        <PanelState query={query} label="users" skeleton="h-5">
                            {() =>
                                audience === 'user' ? (
                                    <PickUser
                                        users={users}
                                        search={search}
                                        userId={userId}
                                        onSearch={(value) => change({ search: value, userId: null })}
                                        onPick={(id) => change({ userId: id })}
                                    />
                                ) : (
                                    <p className="text-xs text-fi-muted">
                                        {peopleText(group.length)}
                                        {audience === 'moderators' && ', including admins'}
                                    </p>
                                )
                            }
                        </PanelState>
                    </div>
                </div>
                <Field
                    as="input"
                    type="text"
                    label="Title"
                    value={form.title}
                    length={commentLength(title)}
                    max={TITLE_MAX}
                    onChange={(value) => change({ title: value })}
                    readOnly={busy}
                    className="min-h-11"
                />
                <Field
                    as="textarea"
                    rows={5}
                    label="Message"
                    value={form.message}
                    length={commentLength(message)}
                    max={MESSAGE_MAX}
                    onChange={(value) => change({ message: value })}
                    readOnly={busy}
                    className="resize-y py-3"
                />
                {failure && (
                    <p role="alert" className="text-sm text-fi-loss">
                        {failure}
                    </p>
                )}
                <p ref={result} role="status" tabIndex={-1} className={sent ? 'text-sm font-semibold text-fi-win' : 'sr-only'}>
                    {sent}
                </p>
                <div className="flex flex-wrap justify-end gap-3">
                    <Button
                        onClick={() => setPreview({ kind: 'announcement', title, body: message, created_at: new Date().toISOString() })}
                        disabled={!written}
                    >
                        Preview
                    </Button>
                    {/* aria-disabled while sending, not disabled: it keeps the focus. */}
                    <Button type="submit" variant="primary" disabled={!ready} aria-disabled={busy || undefined}>
                        {busy ? 'Sending…' : 'Send notice'}
                    </Button>
                </div>
            </form>
            {preview && <NoticeBox notice={preview} onClose={() => setPreview(null)} />}
        </Panel>
    )
}

export default SendNotice
