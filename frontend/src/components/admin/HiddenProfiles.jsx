import React, { useEffect, useRef, useState } from 'react'
import { EmptyState, Inset } from '../football/ui'
import HideProfile from './HideProfile'
import LocalTime from './LocalTime'
import { Panel, PanelState } from './Panel'

/** Panel for moderators and admins: whose profile is hidden, and "Show profile again". `query` is the useApi query of it; `onChanged` runs after each change. */
const HiddenProfiles = ({ query, onChanged }) => {
    const [shown, setShown] = useState([]) // rows shown again here, until the new rows are there
    const [message, setMessage] = useState('') // for screen readers
    const body = useRef(null)

    // The pressed button goes away with its row, and focus would be lost with it.
    useEffect(() => {
        if (shown.length && document.activeElement === document.body) body.current?.focus()
    }, [shown])

    const showAgain = (row, text) => {
        setShown((list) => [...list, row])
        setMessage(text)
        onChanged?.()
    }

    return (
        <Panel title="Hidden profiles" subtitle="Others see a neutral name and no photo until you show the profile again">
            <p role="status" className="sr-only">
                {message}
            </p>
            <div ref={body} tabIndex={-1}>
                <PanelState query={query} label="hidden profiles">
                    {(data) => {
                        const rows = data.profiles.filter((row) => !shown.includes(row))
                        return rows.length === 0 ? (
                            <EmptyState title="No profile is hidden." />
                        ) : (
                            <ul aria-label="Hidden profiles" className="flex flex-col gap-4">
                                {rows.map((row) => (
                                    <li key={row.public_id}>
                                        <Inset className="flex flex-wrap items-center justify-between gap-3 p-4">
                                            <div className="min-w-0">
                                                <p className="text-sm break-words text-fi-muted">
                                                    <span className="font-semibold text-fi-strong">{row.name}</span>
                                                    {row.email && ` (${row.email})`}
                                                </p>
                                                <p className="mt-1 text-xs text-fi-muted">
                                                    “{row.shown_as}” on comments · Hidden since <LocalTime iso={row.hidden_at} />
                                                </p>
                                            </div>
                                            <div className="flex flex-wrap items-center gap-2">
                                                <HideProfile name={row.name} publicId={row.public_id} hidden onChanged={(_, text) => showAgain(row, text)} />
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

export default HiddenProfiles
