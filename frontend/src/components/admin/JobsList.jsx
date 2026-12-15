import React from 'react'
import { AlertTriangle, CheckCircle2, CircleDashed, MinusCircle, XCircle } from 'lucide-react'
import { Inset, Pill } from '../football/ui'
import LocalTime from './LocalTime'

// The word is always shown: colour is never the only signal.
const STATES = {
    ok: { label: 'OK', tone: 'win', Icon: CheckCircle2 },
    degraded: { label: 'Degraded', tone: 'draw', Icon: AlertTriangle },
    failed: { label: 'Failed', tone: 'loss', Icon: XCircle },
    off: { label: 'Off', tone: 'neutral', Icon: MinusCircle },
    never: { label: 'Not run yet', tone: 'neutral', Icon: CircleDashed },
}

const DEFAULT_DETAIL = { off: 'Turned off on this server.', never: 'No run recorded since the status log was added.' }

/** Last run of each background job: state, what happened and when. */
const JobsList = ({ jobs }) => (
    <ul className="flex flex-col gap-4">
        {jobs.map((job) => {
            const state = STATES[job.state] ?? STATES.never
            return (
                <li key={job.name}>
                    <Inset className="flex flex-col gap-2 p-4">
                        <div className="flex items-center justify-between gap-2">
                            <p className="font-semibold text-fi-strong">{job.label}</p>
                            <Pill tone={state.tone}>
                                <state.Icon className="size-3.5" aria-hidden="true" />
                                {state.label}
                            </Pill>
                        </div>
                        <p className="text-sm text-fi-text">{job.detail || DEFAULT_DETAIL[job.state] || '—'}</p>
                        {job.at && (
                            <p className="text-xs text-fi-muted">
                                Last run <LocalTime iso={job.at} />
                            </p>
                        )}
                    </Inset>
                </li>
            )
        })}
    </ul>
)

export default JobsList
