import React from 'react'
import { setRoomState } from '../../services/communityApi'
import { DANGER_BUTTON, SMALL_BUTTON } from '../../utils/comments'
import ActionButton from './ActionButton'

/** For moderators: make a room read-only or open it again. Only admins close one or open a closed one. `onChanged` gets the new state after a change; everyone else in the room sees it too. */
const RoomTools = ({ id, name, state, isAdmin, onChanged }) => {
    const change = (to, question) => async () => {
        if (!window.confirm(question)) return
        await setRoomState(id, to)
        await onChanged(to)
    }
    return (
        <div role="group" aria-label={`Moderate the ${name} room`} className="flex flex-wrap items-center gap-2">
            {state === 'open' ? (
                <ActionButton
                    onAction={change('read_only', `Make ${name} read-only? Everyone can still read it, but nobody can write or react until it is opened again.`)}
                    busyText="Changing…"
                    className={SMALL_BUTTON}
                >
                    Make read-only
                </ActionButton>
            ) : (
                <ActionButton onAction={change('open', `Open ${name} again? Everyone in it can write.`)} busyText="Opening…" className={SMALL_BUTTON}>
                    Open again
                </ActionButton>
            )}
            {isAdmin && state !== 'closed' && (
                <ActionButton
                    onAction={change('closed', `Close ${name}? Nobody can read or write in it until an admin opens it again. Its messages stay.`)}
                    busyText="Closing…"
                    className={`${SMALL_BUTTON} ${DANGER_BUTTON}`}
                >
                    Close room
                </ActionButton>
            )}
        </div>
    )
}

export default RoomTools
