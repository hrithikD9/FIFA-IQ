import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useNotifications } from '../../context/useNotifications'
import { useNow } from '../../hooks/useNow'
import { answerMatchInvitation } from '../../services/communityApi'
import { commentError } from '../../utils/comments'
import { kickoffText } from '../../utils/matchRooms'
import { Button } from '../football/ui'
import Band from './Band'
import InviteFrame from './InviteFrame'
import MatchLogos from './MatchLogos'
import { matchLook } from './roomLook'

/**
 * The invitation to the room of a match of the user's favourite club: what the page asks by itself (CommunityPrompts.jsx) and what its
 * notification opens. Both have everything in the `notice`. Closing it with Escape means "Not now", which is never asked again.
 */
const MatchInviteBox = ({ notice, onClose }) => {
    const { room_id: id, kickoff, home, away } = notice.data
    const { invitationAnswered } = useNotifications()
    const navigate = useNavigate()
    const now = useNow()
    const [joining, setJoining] = useState(false)
    const [failure, setFailure] = useState('')
    const started = Date.parse(kickoff) <= now

    const close = () => {
        if (joining) return
        onClose()
        answerMatchInvitation(id, 'not_now').then(invitationAnswered, () => {}) // if this isn't saved, the next page asks again
    }

    const join = async () => {
        setJoining(true)
        setFailure('')
        try {
            await answerMatchInvitation(id, 'join')
            onClose()
            navigate(`/community/${id}`, { state: { opened: true } })
            invitationAnswered()
        } catch (error) {
            setFailure(commentError(error))
            setJoining(false)
        }
    }

    return (
        <InviteFrame
            look={matchLook(home, away)}
            band={<Band match={{ home, away }} className="h-2.5" />}
            logo={<MatchLogos match={{ home, away }} className="size-12 sm:size-14" />}
            eyebrow={started ? 'Match room · live now' : 'Match room'}
            title={notice.title}
            text={
                <>
                    <p className="font-semibold text-fi-strong">Join the chat?</p>
                    <p>
                        {!started && `Kick-off: ${kickoffText(kickoff, now)}. `}
                        Fans of both clubs are in this room. It doesn’t count as one of your 3 club rooms.
                    </p>
                </>
            }
            failure={failure}
            onCancel={close}
            onClose={onClose}
            actions={
                <>
                    <Button onClick={close} disabled={joining}>
                        Not now
                    </Button>
                    <Button variant="primary" onClick={join} disabled={joining}>
                        {joining ? 'Joining…' : 'Join'}
                    </Button>
                </>
            }
        />
    )
}

export default MatchInviteBox
