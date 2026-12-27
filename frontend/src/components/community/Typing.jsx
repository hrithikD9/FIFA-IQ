import React from 'react'
import { textLang } from '../../utils/comments'

const Name = ({ children }) => (
    <bdi lang={textLang(children)} className="min-w-0 truncate font-semibold">
        {children}
    </bdi>
)

/** Who is typing, on a line that is always there, so that the messages never move. `names`: of the others. */
const Typing = ({ names }) => (
    <p role="status" className="flex h-6 items-center text-xs whitespace-pre text-fi-muted">
        {names.length === 1 && (
            <>
                <Name>{names[0]}</Name> is typing…
            </>
        )}
        {names.length === 2 && (
            <>
                <Name>{names[0]}</Name> and <Name>{names[1]}</Name> are typing…
            </>
        )}
        {names.length > 2 && `${names.length} people are typing…`}
    </p>
)

export default Typing
