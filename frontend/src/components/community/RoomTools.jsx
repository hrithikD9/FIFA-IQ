import React from 'react'
import { setRoomState } from '../../services/communityApi'
import { DANGER_BUTTON, SMALL_BUTTON } from '../../utils/comments'
import { useConfirm } from '../useConfirm'
import ActionButton from './ActionButton'

/** For moderators: make a room read-only or open it again. Only admins close one or open a closed one. `ended`: a match room whose match is over, which stays read-only. `onChanged` gets the new state after a change; everyone else in the room sees it too. */
const RoomTools = ({ id, name, state, isAdmin, ended, onChanged }) => {
    const ask = useConfirm(
        (to) =>
            ({
                read_only: state === 'open' && {
                    title: `Make ${name} read-only?`,
                    text: 'Everyone can still read it, but nobody can write or react until it is opened again.',
                    action: 'Make read-only',
                    danger: true,
                },
                open: state !== 'open' && { title: `Open ${name} again?`, text: ended ? 'Everyone can read it until it is deleted.' : 'Everyone in it can write.', action: 'Open again', about: state },
                closed: isAdmin &&
                    state !== 'closed' && {
                        title: `Close ${name}?`,
                        text: 'Nobody can read or write in it until an admin opens it again. Its messages stay.',
                        action: 'Close room',
                        danger: true,
                    },
            })[to],
    )
    const change = (to) => ({
        ask: () => ask(to),
        onAction: async () => {
            await setRoomState(id, to)
            await onChanged(to)
        },
    })
    return (
        <div role="group" aria-label={`Moderate the ${name} room`} className="flex flex-wrap items-center gap-2">
            {ended && state !== 'closed' ? null : state === 'open' ? (
                <ActionButton {...change('read_only')} busyText="Changing…" className={SMALL_BUTTON}>
                    Make read-only
                </ActionButton>
            ) : (
                <ActionButton {...change('open')} busyText="Opening…" className={SMALL_BUTTON}>
                    Open again
                </ActionButton>
            )}
            {isAdmin && state !== 'closed' && (
                <ActionButton {...change('closed')} busyText="Closing…" className={`${SMALL_BUTTON} ${DANGER_BUTTON}`}>
                    Close room
                </ActionButton>
            )}
        </div>
    )
}

export default RoomTools
