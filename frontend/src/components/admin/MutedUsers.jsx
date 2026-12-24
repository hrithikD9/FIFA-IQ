import React, { useEffect, useRef, useState } from 'react'
import { endMute } from '../../services/commentsApi'
import { commentError } from '../../utils/comments'
import { Button, EmptyState, Inset } from '../football/ui'
import LocalTime from './LocalTime'
import { Panel, PanelState } from './Panel'

/** One muted person. `onEnd()` resolves to an error message, or to nothing when the row is about to go. */
const Mute = ({ mute: m, onEnd }) => {
    const [busy, setBusy] = useState(false)
    const [failure, setFailure] = useState('')
    const button = useRef(null)

    // A disabled button loses focus: give it back once a refused action has enabled it again.
    useEffect(() => {
        if (failure && !busy && document.activeElement === document.body) button.current.focus()
    }, [failure, busy])

    const end = async () => {
        setBusy(true)
        setFailure('')
        const message = await onEnd()
        if (!message) return
        setFailure(message)
        setBusy(false)
    }

    return (
        <Inset className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0">
                <p className="text-sm break-words text-fi-muted">
                    <span className="font-semibold text-fi-strong">{m.name}</span>
                    {m.email && ` (${m.email})`}
                </p>
                <p className="mt-1 text-xs text-fi-muted">
                    Muted until <LocalTime iso={m.muted_until} />
                </p>
            </div>
            <Button ref={button} onClick={end} disabled={busy} aria-label={`End mute of ${m.name}`}>
                {busy ? 'Ending…' : 'End mute'}
            </Button>
            {failure && (
                <p role="alert" className="basis-full text-[13px] text-fi-loss">
                    {failure}
                </p>
            )}
        </Inset>
    )
}

/** Panel for moderators and admins: who is muted now. `query` is the useApi query of it; `onEnded` runs after each "End mute". */
const MutedUsers = ({ query, onEnded }) => {
    const [ended, setEnded] = useState([]) // rows ended here; a reload brings new rows
    const [message, setMessage] = useState('') // for screen readers
    const body = useRef(null)

    // The pressed button goes away with its row, and focus would be lost with it.
    useEffect(() => {
        if (ended.length && document.activeElement === document.body) body.current?.focus()
    }, [ended])

    const end = async (mute) => {
        try {
            await endMute(mute.id)
        } catch (error) {
            if (error?.status !== 404) return commentError(error) // 404: it is over already
        }
        setEnded((list) => [...list, mute])
        setMessage(`${mute.name} can comment again.`)
        onEnded?.()
    }

    return (
        <Panel title="Muted users" subtitle="They can’t post or edit comments until the mute ends">
            <p role="status" className="sr-only">
                {message}
            </p>
            <div ref={body} tabIndex={-1}>
                <PanelState query={query} label="muted users">
                    {(data) => {
                        const rows = data.mutes.filter((m) => !ended.includes(m))
                        return rows.length === 0 ? (
                            <EmptyState title="Nobody is muted." />
                        ) : (
                            <ul aria-label="Muted users" className="flex flex-col gap-4">
                                {rows.map((m) => (
                                    <li key={m.id}>
                                        <Mute mute={m} onEnd={() => end(m)} />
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

export default MutedUsers
