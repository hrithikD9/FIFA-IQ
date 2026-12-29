import React, { useState } from 'react'
import { AlertTriangle, CheckCircle2, CircleDashed, MinusCircle, XCircle } from 'lucide-react'
import { setLiveAlerts } from '../../services/dashboardApi'
import { Inset, Pill, Switch } from '../football/ui'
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

/** Goals, red cards and countdowns on or off for everyone. `loaded`: as in the last answer. */
const LiveAlerts = ({ loaded, onChanged }) => {
    const [changed, setChanged] = useState(null) // until the new answer is there
    const [saving, setSaving] = useState(false)
    const [failure, setFailure] = useState('')
    const on = changed?.loaded === loaded ? changed.on : loaded

    const change = async (to) => {
        if (saving) return
        setSaving(true)
        setChanged({ loaded, on: to })
        setFailure('')
        try {
            await setLiveAlerts(to)
            onChanged?.()
        } catch (error) {
            setChanged(null)
            setFailure(error?.message || 'Couldn’t save. Please try again.')
        } finally {
            setSaving(false)
        }
    }

    return (
        <div className="mt-1 flex flex-col gap-2 border-t border-fi-border/70 pt-3">
            <div className="flex items-center gap-3">
                <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-fi-strong">Goals, red cards and countdowns</span>
                    <span className="block text-xs text-fi-muted">For everyone. Off: nobody gets them, and nobody sees a goal card or a red card. Kick-offs and results still come.</span>
                </span>
                <Switch checked={on} onChange={change} label="Goals, red cards and countdowns" />
            </div>
            {failure && (
                <p role="alert" className="text-sm text-fi-loss">
                    {failure}
                </p>
            )}
        </div>
    )
}

/** Where the scorers and the red cards come from. `events`: { ready, used, left, reserve, answer: { at, ok, text }, unmatched, sent }. */
const ApiFootball = ({ events }) => (
    <div className="mt-1 flex flex-col gap-2 border-t border-fi-border/70 pt-3 text-xs text-fi-muted">
        <p className="flex items-center justify-between gap-2 text-sm font-semibold text-fi-strong">
            API-Football
            <Pill tone={events.ready ? 'win' : 'neutral'}>{events.ready ? 'Set up' : 'Not set up'}</Pill>
        </p>
        {!events.ready && <p>API_FOOTBALL_KEY isn’t set on the server. Goals come without the scorer, and there are no red cards.</p>}
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 [&>dd]:text-right [&>dd]:wrap-break-word [&>dd]:text-fi-text">
            <dt>Requests today</dt>
            <dd>
                {events.used} used, {events.left} left ({events.reserve} stay unused)
            </dd>
            <dt>Last answer</dt>
            <dd className={events.answer && !events.answer.ok ? 'font-semibold' : ''}>
                {events.answer ? (
                    <>
                        {events.answer.text} <LocalTime iso={events.answer.at} />
                    </>
                ) : (
                    'None yet'
                )}
            </dd>
            <dt>Red cards sent in 24 hours</dt>
            <dd>{events.sent}</dd>
            <dt>Matches not found there in 24 hours</dt>
            <dd>{events.unmatched.length ? events.unmatched.join(', ') : 'None'}</dd>
        </dl>
    </div>
)

/** Last run of each background job: state, what happened and when. The live watcher has a switch, and what it gets from API-Football. */
const JobsList = ({ jobs, liveAlerts, liveEvents, onChanged }) => (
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
                                {job.name === 'live_watcher' ? 'Last look' : 'Last run'} <LocalTime iso={job.at} />
                            </p>
                        )}
                        {job.name === 'live_watcher' && liveAlerts != null && <LiveAlerts loaded={liveAlerts} onChanged={onChanged} />}
                        {job.name === 'live_watcher' && liveEvents && <ApiFootball events={liveEvents} />}
                    </Inset>
                </li>
            )
        })}
    </ul>
)

export default JobsList
