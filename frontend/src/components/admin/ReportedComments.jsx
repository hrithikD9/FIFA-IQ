import React from 'react'
import { Link } from 'react-router-dom'
import { clearCommentReports, removeComment } from '../../services/commentsApi'
import { withReplies } from '../../utils/comments'
import Reported from './Reported'

const LINK = 'font-semibold text-fi-link hover:text-fi-accent-light'

const COMMENTS = {
    list: 'comments',
    noun: (c) => (c.parent_id ? 'reply' : 'comment'),
    whole: withReplies,
    where: (c) => {
        const parentLink = `/results/${c.external_match_id}#comment-${c.parent_id ?? c.id}`
        return (
            <>
                <Link to={c.parent_id ? `${parentLink}-reply-${c.id}` : parentLink} className={LINK}>
                    {c.match ? `${c.match.home} vs ${c.match.away}` : `Match ${c.external_match_id}`} →
                </Link>
                {c.parent_id && (
                    <>
                        {' · '}
                        <Link to={parentLink} className={LINK}>
                            Comment it replies to →
                        </Link>
                    </>
                )}
            </>
        )
    },
    remove: (id) => removeComment(id),
    keep: (id) => clearCommentReports(id),
    muteFrom: (c) => ({ commentId: c.id }),
}

/** The reported match comments and replies. Props: see Reported. */
const ReportedComments = (props) => <Reported kind={COMMENTS} {...props} />

export default ReportedComments
