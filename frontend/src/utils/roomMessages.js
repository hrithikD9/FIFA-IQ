// The messages of an open chat room. The state is { room, messages, more, mutedUntil, opened }: `messages` oldest first,
// `more`: there are older ones, `opened`: the newest id when the room was opened. Messages that came live or were posted here
// have an `arrival`, a number that goes up: a load that began earlier may not have them yet.

export const EMPTY_ROOM = { room: null, messages: [], more: false, mutedUntil: null, opened: 0 }

const byId = (a, b) => a.id - b.id

/** The newest id that arrived up to `since`, or 0. */
export const newestId = (messages, since = Infinity) => messages.findLast((m) => !(m.arrival > since))?.id ?? 0

/**
 * The state after loading the latest messages (`loaded`: { room, messages: oldest first, more, muted_until }). What isn't in the
 * answer any more was deleted, except what arrived after `since`, and older pages. If there is a gap between those and the
 * answer, they go. `gone`: the ids of messages deleted while it loaded.
 */
export const withLatest = (state, loaded, since, gone) => {
    const { messages, more } = loaded
    const ids = new Set(messages.map((m) => m.id))
    const first = messages[0]?.id
    const older = more && first <= newestId(state.messages, since) ? state.messages.filter((m) => m.id < first && !(m.arrival > since)) : []
    const arrived = state.messages.filter((m) => m.arrival > since && !ids.has(m.id))
    return {
        room: loaded.room,
        messages: [...older, ...messages, ...arrived].filter((m) => !gone.has(m.id)).sort(byId),
        more: older.length ? state.more : more,
        mutedUntil: loaded.muted_until,
        opened: state.room ? state.opened : newestId(messages),
    }
}

/** With the page of messages before the message `before`, unless the list begins elsewhere by now. */
export const withOlder = (state, loaded, before, gone) =>
    state.messages[0]?.id === before ? { ...state, messages: [...loaded.messages.filter((m) => !gone.has(m.id)), ...state.messages], more: loaded.more } : state

/** With new messages and without deleted ones. One that is there already is replaced, never shown twice. */
export const withChanges = (state, added, gone, arrival) => {
    const ids = new Set(added.map((m) => m.id))
    const news = added.map((m) => ({ ...m, arrival }))
    return { ...state, messages: [...state.messages.filter((m) => !ids.has(m.id)), ...news].filter((m) => !gone.has(m.id)).sort(byId) }
}
