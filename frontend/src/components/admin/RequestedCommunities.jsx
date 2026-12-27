import React, { useEffect, useId, useRef, useState } from 'react'
import { decideRequest } from '../../services/communityApi'
import { DANGER_BUTTON, SUCCESS_BUTTON, commentError, textLang } from '../../utils/comments'
import { Button, EmptyState, Inset } from '../football/ui'
import { useConfirm } from '../useConfirm'
import LocalTime from './LocalTime'
import { Panel, PanelState } from './Panel'

const MAX = 60
const peopleText = (n) => `${n.toLocaleString()} ${n === 1 ? 'person' : 'people'}`

const Club = ({ club, onDecided }) => {
    const id = useId()
    const [name, setName] = useState(club.name)
    const [busy, setBusy] = useState('')
    const [failure, setFailure] = useState('')

    const called = name.trim()
    const ask = useConfirm((decision) => {
        const told = `${club.people === 1 ? 'The person' : `The ${peopleText(club.people)}`} who asked will get a notice.`
        return decision === 'approved'
            ? { title: `Open a room for “${called}”?`, text: `${told} Nobody is put into the room.`, action: 'Open room' }
            : { title: `Decline the request for “${club.name}”?`, text: told, action: 'Decline', danger: true }
    })

    const decide = async (decision) => {
        if (busy) return
        if (decision === 'approved' && !called) return setFailure('Write the room’s name first.')
        if (!(await ask(decision))) return
        setBusy(decision)
        setFailure('')
        try {
            await decideRequest(club.key, decision, decision === 'approved' ? called : undefined)
            onDecided(club, decision === 'approved' ? `The room “${called}” is open.` : `The request for “${club.name}” is declined.`)
        } catch (error) {
            setFailure(commentError(error))
            setBusy('')
        }
    }

    return (
        <Inset className="flex flex-col gap-4 p-4">
            <div className="flex flex-col gap-1">
                <h3 lang={textLang(club.name)} className="font-semibold break-words text-fi-strong">
                    {club.name}
                </h3>
                <p className="text-sm text-fi-text">
                    {peopleText(club.people)} asked · {club.people === 1 ? <LocalTime iso={club.last_asked_at} /> : <>first <LocalTime iso={club.first_asked_at} /> · last <LocalTime iso={club.last_asked_at} /></>}
                </p>
                {club.other_names.length > 0 && (
                    <p lang={textLang(club.other_names.join())} className="text-[13px] break-words text-fi-muted">
                        <span lang="en">Also written:</span> {club.other_names.join(', ')}
                    </p>
                )}
            </div>
            <div className="flex flex-wrap items-end gap-2">
                <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
                    <label htmlFor={id} className="text-[13px] text-fi-muted">
                        Name of the room <span className="sr-only">for {club.name}</span>
                    </label>
                    <input
                        id={id}
                        type="text"
                        value={name}
                        lang={textLang(name)}
                        maxLength={MAX}
                        autoComplete="off"
                        aria-invalid={Boolean(failure)}
                        aria-describedby={failure ? `${id}-problem` : undefined}
                        onChange={(e) => {
                            setName(e.target.value)
                            setFailure('')
                        }}
                        className={`min-h-11 w-full rounded-xl border bg-fi-surface px-3 text-sm text-fi-strong focus:outline-none ${failure ? 'border-fi-loss' : 'border-fi-border focus:border-fi-accent'}`}
                    />
                </div>
                {/* aria-disabled, not disabled: it keeps the focus while saving. */}
                <Button onClick={() => decide('approved')} aria-disabled={Boolean(busy) || undefined} aria-label={`Approve ${club.name}`} className={SUCCESS_BUTTON}>
                    {busy === 'approved' ? 'Approving…' : 'Approve'}
                </Button>
                <Button onClick={() => decide('declined')} aria-disabled={Boolean(busy) || undefined} aria-label={`Decline ${club.name}`} className={DANGER_BUTTON}>
                    {busy === 'declined' ? 'Declining…' : 'Decline'}
                </Button>
            </div>
            {failure && (
                <p id={`${id}-problem`} role="alert" className="text-[13px] text-fi-loss">
                    {failure}
                </p>
            )}
        </Inset>
    )
}

/** Admin panel: the clubs that people ask a room for, each once, never who asked. `query`: the useFreshApi query of them; `onChanged` runs after each decision. */
const RequestedCommunities = ({ query, onChanged }) => {
    const [decided, setDecided] = useState(() => new Set()) // by loaded row, until the new rows are there
    const [message, setMessage] = useState('')
    const body = useRef(null)

    // The pressed button is gone, and focus would be lost with it.
    useEffect(() => {
        if (decided.size && document.activeElement === document.body) body.current?.focus({ preventScroll: true })
    }, [decided])

    const onDecided = (club, text) => {
        setDecided((set) => new Set(set).add(club))
        setMessage(text)
        onChanged?.()
    }

    return (
        <Panel title="Requested communities" subtitle="Clubs that people want a chat room for">
            <div ref={body} tabIndex={-1} data-list="requests" className="outline-none">
                <p role="status" className="text-sm break-words text-fi-win not-empty:mb-4">
                    {message}
                </p>
                <PanelState query={query} label="the requests">
                    {(data) => {
                        const open = data.requests.filter((c) => !decided.has(c))
                        if (!open.length) return <EmptyState title="Nobody is waiting for a room." />
                        return (
                            <ul aria-label="Requested communities" className="flex flex-col gap-3">
                                {open.map((c) => (
                                    <li key={c.key} data-row={c.key}>
                                        <Club club={c} onDecided={onDecided} />
                                    </li>
                                ))}
                            </ul>
                        )
                    }}
                </PanelState>
            </div>
        </Panel>
    )
}

export default RequestedCommunities
