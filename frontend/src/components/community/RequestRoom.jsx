import React, { useEffect, useId, useRef, useState } from 'react'
import { requestRoom, takeRequestBack } from '../../services/communityApi'
import { commentError, textLang } from '../../utils/comments'
import { Button } from '../football/ui'
import ActionButton from './ActionButton'

const MAX = 60

const Name = ({ children }) => <span lang={textLang(children)}>{children}</span>

/**
 * "Request a community", for a club that isn't in our team list, and the user's own open requests. `asked`: those, from
 * useRooms(). `startName`: what they searched for. `offer(rooms)` shows the rooms of a club that has one already.
 * `onChanged` asks for the requests again, and returns an error or null.
 */
const RequestRoom = ({ asked, startName = '', offer, onChanged }) => {
    const id = useId()
    const section = useRef(null)
    const opener = useRef(null)
    const field = useRef(null)
    const [open, setOpen] = useState(false)
    const [name, setName] = useState(startName)
    const [busy, setBusy] = useState(false)
    const [failure, setFailure] = useState('')
    const [done, setDone] = useState(null) // { text, id }: with an `id`, only while that request is open
    const [rooms, setRooms] = useState([])

    useEffect(() => {
        if (open) field.current.focus()
    }, [open])

    const close = () => {
        setOpen(false)
        setFailure('')
        setRooms([])
    }

    const submit = async (e) => {
        e.preventDefault()
        if (busy) return
        setRooms([])
        if (!name.trim()) return setFailure('Write the club’s name first.')
        setBusy(true)
        setFailure('')
        try {
            const answer = await requestRoom(name.trim())
            if (answer.request) {
                const problem = await onChanged()
                close()
                setName('')
                setDone({
                    text: <>You asked for <Name>{answer.request.name}</Name>. You’ll get a notice when an admin has decided.</>,
                    id: problem ? undefined : answer.request.id, // not in `asked` yet
                })
                opener.current.focus()
            } else {
                setRooms(answer.rooms)
            }
        } catch (error) {
            setFailure(commentError(error))
        } finally {
            setBusy(false)
        }
    }

    const takeBack = async (request) => {
        await takeRequestBack(request.id)
        await onChanged()
        setDone({ text: <>Your request for <Name>{request.name}</Name> is taken back.</> })
        section.current?.focus({ preventScroll: true }) // its button is gone
    }

    return (
        <section ref={section} tabIndex={-1} aria-label="Request a community" className="flex flex-col gap-3 border-t border-fi-border px-2 pt-4 outline-none">
            <div className="flex flex-col items-start gap-2">
                <p className="text-[13px] text-fi-muted">Is your club missing? Ask for a room for it.</p>
                {/* Not gone while the form is open, so that the focus can come back to it. */}
                <Button
                    ref={opener}
                    aria-expanded={open}
                    onClick={() => {
                        setDone(null)
                        if (open) close()
                        else setOpen(true)
                    }}
                >
                    Request a community
                </Button>
            </div>
            <div>
                {open && (
                    <form onSubmit={submit} noValidate className="flex flex-col gap-2">
                        <label htmlFor={id} className="text-[13px] font-semibold text-fi-strong">
                            Name of the club
                        </label>
                        <input
                            id={id}
                            ref={field}
                            type="text"
                            value={name}
                            lang={textLang(name)}
                            maxLength={MAX}
                            autoComplete="off"
                            aria-invalid={Boolean(failure)}
                            aria-describedby={failure ? `${id}-problem ${id}-help` : `${id}-help`}
                            onChange={(e) => {
                                setName(e.target.value)
                                setFailure('')
                                setRooms([])
                            }}
                            className={`min-h-11 w-full rounded-xl border bg-fi-inset px-3 text-sm text-fi-strong focus:outline-none ${failure ? 'border-fi-loss' : 'border-fi-border focus:border-fi-accent'}`}
                        />
                        {failure && (
                            <p id={`${id}-problem`} role="alert" className="text-[13px] text-fi-loss">
                                {failure}
                            </p>
                        )}
                        <p id={`${id}-help`} className="text-xs text-fi-muted">
                            An admin decides, and you get a notice.
                        </p>
                        <div className="flex flex-wrap gap-2">
                            <Button type="submit" variant="primary" aria-disabled={busy || undefined}>
                                {busy ? 'Sending…' : 'Send request'}
                            </Button>
                            <Button
                                onClick={() => {
                                    close()
                                    opener.current.focus()
                                }}
                            >
                                Cancel
                            </Button>
                        </div>
                    </form>
                )}
                {/* Always there, so that screen readers read what comes into it. */}
                <div role="status" className="text-[13px] break-words text-fi-text not-empty:mt-3">
                    {rooms.length > 0 ? 'No need to ask: this club has a room already.' : (!done?.id || asked.some((r) => r.id === done.id)) && done?.text}
                </div>
            </div>
            {rooms.length > 0 && <div className="-mx-2">{offer(rooms)}</div>}
            {asked.length > 0 && (
                <div className="flex flex-col gap-1.5">
                    <h2 id={`${id}-asked`} className="text-[11px] font-semibold tracking-[0.12em] text-fi-muted uppercase">
                        Your requests
                    </h2>
                    <ul aria-labelledby={`${id}-asked`} className="flex flex-col gap-1">
                        {asked.map((r) => (
                            <li key={r.id} className="flex flex-wrap items-center gap-2 py-1">
                                <span className="min-w-0 flex-1">
                                    <span lang={textLang(r.name)} className="block text-sm font-semibold break-words text-fi-strong">
                                        {r.name}
                                    </span>
                                    <span className="text-xs text-fi-muted">Waiting for an admin</span>
                                </span>
                                <ActionButton onAction={() => takeBack(r)} busyText="Taking back…" aria-label={`Take back your request for ${r.name}`}>
                                    Take back
                                </ActionButton>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </section>
    )
}

export default RequestRoom
