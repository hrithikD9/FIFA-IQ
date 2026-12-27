import React, { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTeam } from '../../hooks/useClub'
import { setCommunitySwitch, setCommunityVisibility } from '../../services/communityApi'
import { SMALL_BUTTON, commentError, textLang } from '../../utils/comments'
import { fold } from '../../utils/flags'
import RoomLogo from '../community/RoomLogo'
import RoomTools from '../community/RoomTools'
import { Button, EmptyState, Inset, Pill, Segmented, Switch } from '../football/ui'
import { SearchBox } from '../onboarding/WizardSteps'
import { useConfirm } from '../useConfirm'
import MatchRooms from './MatchRooms'
import { Panel, PanelState } from './Panel'

const PAGE = 10

const CHOICES = [
    { value: 'admins', label: 'Admins', now: 'Only admins can see it', ask: 'Show Community only to admins?', action: 'Show only to admins' },
    { value: 'moderators', label: 'Moderators and admins', now: 'Only moderators and admins can see it', ask: 'Show Community only to moderators and admins?', action: 'Show to moderators and admins' },
    { value: 'everyone', label: 'Everyone', now: 'Everyone can see it', ask: 'Open Community to everyone?', action: 'Show to everyone' },
]

// The word is always shown: colour is never the only signal.
const STATES = {
    open: { label: 'Open', tone: 'win' },
    read_only: { label: 'Read-only', tone: 'draw' },
    closed: { label: 'Closed', tone: 'loss' },
}

const usersText = (n) => `${n.toLocaleString()} ${n === 1 ? 'user' : 'users'}`

const effect = (people, from, to) => {
    const more = people[to] - people[from]
    const invited = to === 'everyone' ? ' Everyone with a favourite club is invited to its room, once.' : ''
    if (more > 0) return `${usersText(more)} will get access at once, ${people[to].toLocaleString()} can see it then.${invited}`
    return more < 0 ? `${usersText(-more)} will lose access at once. The rooms and messages stay.` : 'Nobody gets or loses access now.'
}

const Visibility = ({ value, people, onChanged }) => {
    const [saving, setSaving] = useState(false)
    const [failure, setFailure] = useState('')

    const ask = useConfirm((to) => {
        if (to === value) return null
        const { ask: title, action } = CHOICES.find((c) => c.value === to)
        return { title, text: effect(people, value, to), action, danger: people[to] < people[value] }
    })

    const change = async (to) => {
        if (saving || !(await ask(to))) return
        setSaving(true)
        setFailure('')
        try {
            await setCommunityVisibility(to)
            onChanged(to)
        } catch (error) {
            setFailure(commentError(error))
        } finally {
            setSaving(false)
        }
    }

    return (
        <div className="flex flex-col items-start gap-2">
            <p className="text-[13px] text-fi-muted" aria-hidden="true">
                Who can see it
            </p>
            <Segmented options={CHOICES} value={value} onChange={change} label="Who can see Community" />
            <p role="status" className="text-sm text-fi-text">
                {saving ? 'Saving…' : `${CHOICES.find((c) => c.value === value).now}: ${usersText(people[value])}.`}
            </p>
            {failure && (
                <p role="alert" className="text-sm text-fi-loss">
                    {failure}
                </p>
            )}
        </div>
    )
}

const SWITCHES = [
    { name: 'talking', label: '“People are talking” pop-up', hint: 'At most every 15 minutes, when others have written in General or someone’s club rooms in the last 24 hours.' },
    { name: 'typing', label: '“… is typing”', hint: 'In rooms with 2 to 20 people online. With more it is off by itself, because of Supabase’s free limits.' },
    { name: 'mentions', label: 'Mentions with @', hint: 'Off: nobody can be mentioned in new messages. The names in old ones stay.' },
]

/** Parts of Community that can be switched off for everyone. `loaded`: { name: whether it is on }. */
const Switches = ({ loaded, onChanged }) => {
    const [changed, setChanged] = useState({ loaded, on: loaded }) // until the new answer is there
    const [saving, setSaving] = useState(false)
    const [failure, setFailure] = useState('')
    const id = useId()
    const on = changed.loaded === loaded ? changed.on : loaded

    const change = async (name, to) => {
        if (saving) return
        setSaving(true)
        setChanged({ loaded, on: { ...on, [name]: to } })
        setFailure('')
        try {
            await setCommunitySwitch(name, to)
            onChanged?.()
        } catch (error) {
            setChanged({ loaded, on })
            setFailure(commentError(error))
        } finally {
            setSaving(false)
        }
    }

    return (
        <section aria-labelledby={id} className="flex flex-col gap-3">
            <h3 id={id} className="font-semibold text-fi-strong">
                Switches for everyone
            </h3>
            {SWITCHES.map(({ name, label, hint }) => (
                <div key={name} className="flex max-w-xl items-center gap-4">
                    <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-fi-strong">{label}</span>
                        <span className="block text-xs text-fi-muted">{hint}</span>
                    </span>
                    <Switch checked={on[name]} onChange={(to) => change(name, to)} label={label} />
                </div>
            ))}
            {failure && (
                <p role="alert" className="text-sm text-fi-loss">
                    {failure}
                </p>
            )}
        </section>
    )
}

const RoomRow = ({ room, onChanged }) => {
    const club = useTeam(room.club_id)
    const { label, tone } = STATES[room.state]
    return (
        <li>
            <Inset className="flex flex-wrap items-center gap-x-6 gap-y-3 p-4">
                <div className="flex min-w-0 flex-1 basis-52 items-center gap-3">
                    <RoomLogo club={club} general={room.kind === 'general'} name={room.club_id == null ? room.name : null} />
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <p lang={textLang(room.name)} className="font-semibold break-words text-fi-strong">
                            {room.name}
                        </p>
                        <Pill tone={tone}>{label}</Pill>
                    </div>
                </div>
                <dl className="grid w-full grid-cols-3 gap-3 text-sm sm:w-80 sm:grid-cols-[1fr_1fr_auto] sm:whitespace-nowrap">
                    {[
                        ['Members', room.members ?? 'Everyone'],
                        ['Online now', room.online ?? '—'],
                        ['Messages (7 days)', room.messages_7d],
                    ].map(([name, value]) => (
                        <div key={name} className="flex flex-col justify-between">
                            <dt className="text-xs text-fi-muted">{name}</dt>
                            <dd className="font-semibold tabular-nums text-fi-strong">{value.toLocaleString()}</dd>
                        </div>
                    ))}
                </dl>
                <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 xl:w-96">
                    <RoomTools id={room.id} name={room.name} state={room.state} isAdmin onChanged={onChanged} />
                    <Link to={`/community/${room.id}`} aria-label={`Go to the ${room.name} room`} className="text-sm font-semibold text-fi-link hover:text-fi-accent-light">
                        Go to room →
                    </Link>
                </div>
            </Inset>
        </li>
    )
}

const Rooms = ({ rooms, onChanged }) => {
    const id = useId()
    const [query, setQuery] = useState('')
    const [most, setMost] = useState(PAGE)
    const found = rooms.filter((r) => fold(r.name).includes(fold(query)))
    const shown = found.slice(0, most)
    const long = rooms.length > PAGE

    return (
        <section aria-labelledby={id} className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 id={id} className="font-semibold text-fi-strong">
                    Rooms
                </h3>
                {long && (
                    <div className="w-full sm:w-72">
                        <SearchBox
                            value={query}
                            onChange={(text) => {
                                setQuery(text)
                                setMost(PAGE)
                            }}
                            placeholder="Search rooms"
                        />
                    </div>
                )}
            </div>
            {found.length === 0 ? (
                <EmptyState title={`No rooms match “${query.trim()}”`} />
            ) : (
                <ul aria-label="Rooms" className="flex flex-col gap-3">
                    {shown.map((r) => (
                        <RoomRow key={r.id} room={r} onChanged={(state) => onChanged(r, state)} />
                    ))}
                </ul>
            )}
            {long && (
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <p role="status" className="text-sm text-fi-muted tabular-nums">
                        Showing {shown.length} of {found.length}
                    </p>
                    {/* Disabled at the end, not gone, so that the focus stays. */}
                    <Button onClick={() => found.length > most && setMost(most + PAGE)} aria-disabled={found.length <= most || undefined} className={`${SMALL_BUTTON} aria-disabled:opacity-50`}>
                        Show more
                    </Button>
                </div>
            )}
        </section>
    )
}

/** Admin panel: who can see Community, and its rooms. `query` is the useApi query of it; `onChanged` runs after each change. */
const CommunityPanel = ({ query, onChanged }) => {
    // Changed here, by what was loaded, until the new rows are there: who can see it, by the answer; a room's state, by its row.
    const [changed, setChanged] = useState(() => new Map())
    const [message, setMessage] = useState('') // for screen readers
    const body = useRef(null)

    // The pressed button can go away, and focus would be lost with it.
    useEffect(() => {
        if (changed.size && document.activeElement === document.body) body.current?.focus({ preventScroll: true })
    }, [changed])

    const change = (loaded, value) => {
        setChanged((map) => new Map(map).set(loaded, value))
        onChanged?.()
    }

    return (
        <Panel title="Community" subtitle="Who can see the chat rooms, and the state of each room">
            <p role="status" className="sr-only">
                {message}
            </p>
            <div ref={body} tabIndex={-1}>
                <PanelState query={query} label="Community">
                    {(data) => {
                        const rooms = data.rooms.map((r) => ({ ...r, state: changed.get(r) ?? r.state, loaded: r }))
                        const changeRoom = ({ name, loaded }, state) => {
                            setMessage(`${name} is ${STATES[state].label.toLowerCase()} now.`)
                            change(loaded, state)
                        }
                        return (
                            <div className="flex flex-col gap-6">
                                <Visibility value={changed.get(data) ?? data.visible_to} people={data.people} onChanged={(to) => change(data, to)} />
                                {data.invitations && (
                                    <p className="text-sm text-fi-text">
                                        Invitations to a favourite club’s room: {data.invitations.sent.toLocaleString()} sent, {data.invitations.joined.toLocaleString()} joined,{' '}
                                        {data.invitations.not_now.toLocaleString()} not now.
                                    </p>
                                )}
                                {data.switches && <Switches loaded={data.switches} onChanged={onChanged} />}
                                <MatchRooms
                                    rooms={rooms.filter((r) => r.kind === 'match')}
                                    onChanged={changeRoom}
                                    onListed={(text) => {
                                        setMessage(text)
                                        onChanged?.()
                                    }}
                                />
                                <Rooms rooms={rooms.filter((r) => r.kind !== 'match')} onChanged={changeRoom} />
                            </div>
                        )
                    }}
                </PanelState>
            </div>
        </Panel>
    )
}

export default CommunityPanel
