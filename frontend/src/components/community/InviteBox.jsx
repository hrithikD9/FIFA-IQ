import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useNotifications } from '../../context/useNotifications'
import { useApi } from '../../hooks/useApi'
import { answerInvitation, fetchInvitation } from '../../services/communityApi'
import { commentError, textLang } from '../../utils/comments'
import { Button, Skeleton } from '../football/ui'
import { useToast } from '../useToast'
import Band from './Band'
import InviteFrame from './InviteFrame'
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
        <InviteFrame
            look={roomLook(club)}
            band={<Band className="h-2.5 [background-size:80px_100%]" />}
            logo={<RoomLogo club={club} className="size-14 sm:size-16" />}
            eyebrow={club && `You picked ${name}`}
            title={club ? `Join the ${name} community?` : notice.title}
            text={
                club ? (
                    <p>
                        Chat with other {name} fans in a room in the club’s colours. You can be in up to 3 club rooms at a time, plus General. You can leave or swap a room any
                        time.
                    </p>
                ) : query.loading ? (
                    <Skeleton className="h-16" />
                ) : query.error ? (
                    <p>We couldn’t load this invitation. Please try again in a moment.</p>
                ) : (
                    <p>This invitation isn’t open any more: you are in the room already, or it is closed.</p>
                )
            }
            failure={failure}
            onCancel={close}
            onClose={onClose}
            actions={
                <>
                    <Button onClick={close} disabled={joining}>
                        {club ? 'Not now' : 'Close'}
                    </Button>
                    {club && (
                        <Button variant="primary" onClick={join} disabled={joining || (rooms.length > 0 && !leaving)} className="h-auto py-2 whitespace-normal!">
                            {joining ? 'Joining…' : leaving ? `Leave ${leaving.name} and join ${name}` : `Join ${name} community`}
                        </Button>
                    )}
                </>
            }
        >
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
        </InviteFrame>
    )
}

export default InviteBox
