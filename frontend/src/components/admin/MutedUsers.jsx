import React, { useEffect, useRef, useState } from 'react'
import { useNow } from '../../hooks/useNow'
import { timeLeft } from '../../utils/comments'
import MuteControls from '../comments/MuteControls'
import { EmptyState, Inset } from '../football/ui'
import LocalTime from './LocalTime'
import { Panel, PanelState } from './Panel'

/** Panel for moderators and admins: who is muted now, "Unmute" and "Change time". `query` is the useApi query of it; `onChanged` runs after each change. `community`: they may see Community, where a mute counts too. */
const MutedUsers = ({ query, onChanged, community }) => {
    const now = useNow()
    const [changed, setChanged] = useState(() => new Map()) // mutes changed (or null: ended) here, by loaded row, until the new rows are there
    const [message, setMessage] = useState('') // for screen readers
    const body = useRef(null)

    // The pressed button goes away with its row, and focus would be lost with it.
    useEffect(() => {
        if (changed.size && document.activeElement === document.body) body.current?.focus()
    }, [changed])

    const change = (row, mute, text) => {
        setChanged((map) => new Map(map).set(row, mute))
        setMessage(text)
        onChanged?.()
    }

    return (
        <Panel title="Muted users" subtitle={`They can’t post or edit comments${community ? ', or write messages in Community,' : ''} until the mute ends`}>
            <p role="status" className="sr-only">
                {message}
            </p>
            <div ref={body} tabIndex={-1}>
                <PanelState query={query} label="muted users">
                    {(data) => {
                        const rows = data.mutes
                            .map((row) => ({ row, mute: changed.has(row) ? changed.get(row) : row }))
                            .filter(({ mute }) => timeLeft(mute?.muted_until, now))
                        return rows.length === 0 ? (
                            <EmptyState title="Nobody is muted." />
                        ) : (
                            <ul aria-label="Muted users" className="flex flex-col gap-4">
                                {rows.map(({ row, mute }) => (
                                    <li key={row.id}>
                                        <Inset className="flex flex-wrap items-center justify-between gap-3 p-4">
                                            <div className="min-w-0">
                                                <p className="text-sm break-words text-fi-muted">
                                                    <span className="font-semibold text-fi-strong">{row.name}</span>
                                                    {row.email && ` (${row.email})`}
                                                </p>
                                                <p className="mt-1 text-xs text-fi-muted">
                                                    {timeLeft(mute.muted_until, now)} left · Muted until <LocalTime iso={mute.muted_until} />
                                                </p>
                                            </div>
                                            <div className="flex flex-wrap items-center gap-2">
                                                <MuteControls name={row.name} mute={mute} onChanged={(m, text) => change(row, m, text)} />
                                            </div>
                                        </Inset>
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
