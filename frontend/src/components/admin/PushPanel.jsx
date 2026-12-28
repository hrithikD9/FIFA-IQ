import React, { useId, useState } from 'react'
import { setPush } from '../../services/dashboardApi'
import { Button, Inset, Switch } from '../football/ui'
import LocalTime from './LocalTime'
import { Panel, PanelState } from './Panel'

const NUMBERS = [
    { name: 'people', label: 'People who write', hint: 'Different people who have written in one room.' },
    { name: 'minutes', label: 'Within minutes', hint: 'How far back to count them.' },
    { name: 'per_day', label: 'Most per day', hint: 'For one person in 24 hours, all rooms together.' },
    { name: 'gap', label: 'Minutes between two', hint: 'For one person, all rooms together.' },
]

const Talking = ({ settings, limits, busy, onSave }) => {
    const id = useId()
    const [typed, setTyped] = useState({}) // only what was changed, as text
    const value = (name) => typed[name] ?? String(settings[name])
    const wrong = ({ name }) => !/^\d+$/.test(value(name)) || value(name) < limits[name].least || value(name) > limits[name].most
    const changed = NUMBERS.filter(({ name }) => value(name) !== String(settings[name]))

    const save = async (e) => {
        e.preventDefault()
        if (busy || !changed.length || NUMBERS.some(wrong)) return
        if (await onSave(Object.fromEntries(changed.map(({ name }) => [name, Number(value(name))])))) setTyped({})
    }

    return (
        <form onSubmit={save} noValidate aria-labelledby={id} className="flex flex-col gap-3 border-t border-fi-border/70 pt-4">
            <div>
                <h3 id={id} className="font-semibold text-fi-strong">
                    “People are talking” on phones
                </h3>
                <p className="text-xs text-fi-muted">When it is lively in a Community room, the people in it who aren’t there get one notification.</p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {NUMBERS.map((number) => {
                    const { name, label, hint } = number
                    const bad = wrong(number)
                    const { least, most } = limits[name]
                    return (
                        <label key={name} className="flex flex-col gap-1 text-sm font-semibold text-fi-strong">
                            {label}
                            <input
                                type="number"
                                inputMode="numeric"
                                min={least}
                                max={most}
                                value={value(name)}
                                onChange={(e) => setTyped({ ...typed, [name]: e.target.value })}
                                aria-invalid={bad}
                                aria-describedby={`${id}-${name}`}
                                className={`min-h-11 w-full rounded-xl border bg-fi-inset px-3 text-base tabular-nums text-fi-strong ${bad ? 'border-fi-loss' : 'border-fi-border'}`}
                            />
                            <span id={`${id}-${name}`} className={`text-xs font-normal ${bad ? 'text-fi-loss' : 'text-fi-muted'}`}>
                                {bad ? `From ${least} to ${most}.` : `${hint} ${least} to ${most}.`}
                            </span>
                        </label>
                    )
                })}
            </div>
            <Button type="submit" disabled={busy || !changed.length || NUMBERS.some(wrong)} className="self-start">
                Save
            </Button>
        </form>
    )
}

const Content = ({ data, onChanged }) => {
    const [saved, setSaved] = useState(null) // { data, settings } until the new answer is there
    const [busy, setBusy] = useState(false)
    const [said, setSaid] = useState(null)
    const settings = saved?.data === data ? saved.settings : data.settings

    const save = async (change) => {
        setBusy(true)
        setSaid(null)
        try {
            setSaved({ data, settings: await setPush(change) })
            setSaid({ text: 'Saved.' })
            onChanged?.()
            return true
        } catch (error) {
            setSaid({ text: error?.message || 'Couldn’t save. Please try again.', bad: true })
            return false
        } finally {
            setBusy(false)
        }
    }

    return (
        <div className="flex flex-col gap-4">
            {!data.ready && (
                <p role="alert" className="text-sm text-fi-draw">
                    Not ready: the keys are missing or wrong on the server. Fill in VAPID_PRIVATE_KEY and VAPID_SUBJECT on Render (see DEPLOY.md). Until then nothing is sent.
                </p>
            )}
            <div className="flex items-center gap-4">
                <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-fi-strong">Send notifications to devices</span>
                    <span className="block text-xs text-fi-muted">For everyone. Off: nothing goes to phones and computers, and it isn’t sent later. The bell and the pop-ups on the page stay.</span>
                </span>
                <Switch checked={settings.on} onChange={(on) => save({ on })} disabled={busy} label="Send notifications to devices" />
            </div>
            <div className="flex items-center gap-4">
                <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-fi-strong">Ask people to turn notifications on</span>
                    <span className="block text-xs text-fi-muted">A box shortly after opening the site, on devices where they are off. At most twice for each person on a device.</span>
                </span>
                <Switch checked={settings.ask} onChange={(ask) => save({ ask })} disabled={busy} label="Ask people to turn notifications on" />
            </div>
            <Inset className="p-4">
                <dl className="grid grid-cols-2 gap-4 text-sm">
                    {[
                        ['People with it on', data.people],
                        ['Devices', data.devices],
                        ['Sent in 24 hours', data.sent],
                        ['Failed in 24 hours', data.failed],
                    ].map(([name, n]) => (
                        <div key={name}>
                            <dt className="text-xs text-fi-muted">{name}</dt>
                            <dd className="font-display text-xl font-bold tabular-nums text-fi-strong">{n.toLocaleString()}</dd>
                        </div>
                    ))}
                </dl>
                <p className="mt-4 border-t border-fi-border/70 pt-3 text-sm break-words text-fi-text">
                    {data.problem ? (
                        <>
                            Last problem: {data.problem} <LocalTime iso={data.problem_at} className="text-xs text-fi-muted" />
                        </>
                    ) : (
                        'No problems so far.'
                    )}
                </p>
            </Inset>
            <Talking settings={settings} limits={data.limits} busy={busy} onSave={save} />
            <p role="status" className={`text-sm empty:hidden ${said?.bad ? 'text-fi-loss' : 'text-fi-win'}`}>
                {said?.text}
            </p>
        </div>
    )
}

/** Admin panel: notifications on phones and computers. `query`: the useApi query of GET /admin/push. */
const PushPanel = ({ query, onChanged }) => (
    <Panel title="Phone notifications" subtitle="What goes to people’s phones and computers while the site is closed">
        <PanelState query={query} label="the phone notifications">
            {(data) => <Content data={data} onChanged={onChanged} />}
        </PanelState>
    </Panel>
)

export default PushPanel
