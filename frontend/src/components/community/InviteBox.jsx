import React, { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useNotifications } from '../../context/useNotifications'
import { useApi } from '../../hooks/useApi'
import { answerInvitation, fetchInvitation } from '../../services/communityApi'
import { commentError, textLang } from '../../utils/comments'
import { Button, Eyebrow, Skeleton } from '../football/ui'
import { useToast } from '../useToast'
import RoomLogo from './RoomLogo'
import { roomLook } from './roomLook'

/**
 * The invitation to the room of the user's favourite club, in a centred box: both what the page asks by itself (CommunityPrompts.jsx,
 * which has the `invitation` already) and what its notification opens. Closing it with Escape means "Not now".
 */
const InviteBox = ({ notice, onClose }) => {
    const clubId = notice.data.club_id
    const { invitationAnswered } = useNotifications()
    const toast = useToast()
    const navigate = useNavigate()
    const dialog = useRef(null)
    const heading = useRef(null)
    const [ask, setAsk] = useState(!notice.invitation)
    const query = useApi(ask ? `invitation:${clubId}` : null, (signal) => fetchInvitation(clubId, false, signal))
    const [leave, setLeave] = useState(null)
    const [joining, setJoining] = useState(false)
    const [failure, setFailure] = useState('')

    const invitation = query.data ? query.data.invitation : query.error ? null : notice.invitation
    const club = invitation?.club
    const name = club && (club.short_name || club.name)
    const rooms = invitation?.leave ?? []
    const leaving = rooms.find((r) => r.id === leave)

    useEffect(() => {
        if (!dialog.current.open) dialog.current.showModal()
        heading.current.focus() // not a button: a key pressed at this moment must not answer
        const overflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        return () => {
            document.body.style.overflow = overflow
        }
    }, [])

    const close = () => {
        if (joining) return
        onClose()
        // If this isn't saved, the next page asks again.
        if (invitation) answerInvitation(clubId, 'not_now').then(invitationAnswered, () => {})
    }

    const join = async () => {
        setJoining(true)
        setFailure('')
        try {
            const { room } = await answerInvitation(clubId, 'join', leaving?.id)
            onClose()
            toast.push({ type: 'success', title: `You’re in the ${name} room`, message: 'Open it and say hello.', onOpen: () => navigate(`/community/${room.id}`) })
            invitationAnswered()
        } catch (error) {
            setFailure(commentError(error))
            setJoining(false)
            // The room may be closed by now, or they are in 3 others.
            if (ask) query.reload()
            else setAsk(true)
        }
    }

    return (
        <dialog
            ref={dialog}
            role="dialog" // the page tours look for this attribute
            aria-labelledby="invite-title"
            aria-describedby="invite-text"
            onCancel={(e) => {
                e.preventDefault()
                close()
            }}
            onClose={onClose}
            onKeyDown={(e) => e.key === 'Escape' && e.stopPropagation()} // closes only this, not what is open behind it
            {...roomLook(club)}
            className="m-auto w-[calc(100vw-2rem)] max-w-[520px] overflow-hidden rounded-2xl border border-fi-border bg-fi-surface p-0 text-fi-text shadow-2xl backdrop:bg-black/65 backdrop:backdrop-blur-[2px]"
        >
            <div className="flex max-h-[calc(100dvh-4rem)] flex-col">
                <div className="h-2.5 shrink-0 bg-(image:--room-light-band) [background-size:80px_100%] dark:bg-(image:--room-dark-band)" aria-hidden="true" />
                <div className="flex min-h-0 flex-col gap-5 overflow-y-auto p-5 sm:p-8">
                    <div className="flex items-center gap-4">
                        <RoomLogo club={club} className="size-14 sm:size-16" />
                        <div className="min-w-0">
                            {club && <Eyebrow className="text-fi-accent-light!">You picked {name}</Eyebrow>}
                            <h2 id="invite-title" ref={heading} tabIndex={-1} lang={textLang(notice.title)} className="font-display text-xl leading-snug font-bold break-words text-fi-strong outline-none sm:text-2xl">
                                {club ? `Join the ${name} community?` : notice.title}
                            </h2>
                        </div>
                    </div>
                    <div id="invite-text" className="text-[15px] leading-relaxed">
                        {club ? (
                            <p>
                                Chat with other {name} fans in a room in the club’s colours. You can be in up to 3 club rooms at a time, plus General. You can leave or swap a
                                room any time.
                            </p>
                        ) : query.loading ? (
                            <Skeleton className="h-16" />
                        ) : query.error ? (
                            <p>We couldn’t load this invitation. Please try again in a moment.</p>
                        ) : (
                            <p>This invitation isn’t open any more: you are in the room already, or it is closed.</p>
                        )}
                    </div>
                    {rooms.length > 0 && (
                        <fieldset className="flex flex-col gap-1">
                            <legend className="mb-2 text-[15px] font-semibold text-fi-strong">You’re in 3 club rooms already. Choose one to leave, or stay in all three.</legend>
                            {rooms.map((r) => (
                                <label key={r.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-fi-border px-3 has-checked:border-fi-accent has-checked:bg-fi-accent/10">
                                    <input type="radio" name="leave" checked={leave === r.id} onChange={() => setLeave(r.id)} className="size-4 accent-(--color-fi-accent)" />
                                    <span lang={textLang(r.name)} className="min-w-0 text-sm break-words text-fi-strong">
                                        Leave {r.name}
                                    </span>
                                </label>
                            ))}
                        </fieldset>
                    )}
                    {failure && (
                        <p role="alert" className="text-sm text-fi-loss">
                            {failure}
                        </p>
                    )}
                    <div className="flex flex-col-reverse gap-3 sm:flex-row sm:flex-wrap sm:justify-end">
                        <Button onClick={close} disabled={joining}>
                            {club ? 'Not now' : 'Close'}
                        </Button>
                        {club && (
                            <Button variant="primary" onClick={join} disabled={joining || (rooms.length > 0 && !leaving)} className="h-auto py-2 whitespace-normal!">
                                {joining ? 'Joining…' : leaving ? `Leave ${leaving.name} and join ${name}` : `Join ${name} community`}
                            </Button>
                        )}
                    </div>
                </div>
            </div>
        </dialog>
    )
}

export default InviteBox
