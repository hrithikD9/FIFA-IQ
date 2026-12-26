import React from 'react'
import { Link } from 'react-router-dom'
import { clearMessageReports, removeMessage } from '../../services/communityApi'
import Reported from './Reported'

const MESSAGES = {
    list: 'messages',
    noun: () => 'message',
    whole: () => 'message',
    where: (m) => (
        <Link to={`/community/${m.room_id}`} className="font-semibold text-fi-link hover:text-fi-accent-light">
            {m.room_name} room →
        </Link>
    ),
    remove: (id) => removeMessage(id),
    keep: (id) => clearMessageReports(id),
    muteFrom: (m) => ({ messageId: m.id }),
}

/** The reported messages in Community. Props: see Reported. */
const ReportedMessages = (props) => <Reported kind={MESSAGES} {...props} />

export default ReportedMessages
