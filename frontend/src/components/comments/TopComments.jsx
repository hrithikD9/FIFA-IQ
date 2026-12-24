import React, { useEffect, useId, useRef } from 'react'
import { fanTag, rememberStripHeight, textLang } from '../../utils/comments'
import { Button, Card, Eyebrow, Inset, Pill, PlayerAvatar } from '../football/ui'
import CommentActions from './CommentActions'
import HiddenPill from './HiddenPill'

/** "Top fan comments": the two most liked, under the score card. `actions(comment)` are the CommentActions props. */
const TopComments = ({ comments, total, match, actions, heading, onWrite, onSeeAll }) => {
    const id = useId()
    const used = useRef(null) // the comment whose like was pressed last
    const card = useRef(null)
    const shown = comments.map((c) => c.id).join()

    useEffect(() => rememberStripHeight(match.id, card.current.offsetHeight))

    // Taking a like back can move a comment out of the strip, and focus would be lost with it.
    useEffect(() => {
        const gone = used.current != null && !shown.split(',').includes(String(used.current))
        if (!gone) return
        used.current = null
        if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true })
    }, [shown, heading])

    return (
        <Card ref={card} role="region" aria-labelledby={`${id}-title`} className="flex flex-col gap-5 p-5 sm:p-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                    <Eyebrow>Fan comments</Eyebrow>
                    <h2 id={`${id}-title`} ref={heading} tabIndex={-1} className="mt-1 scroll-mt-28 font-display text-xl font-semibold text-fi-strong">
                        Top fan comments
                    </h2>
                </div>
                <div className="flex flex-wrap gap-3">
                    <Button variant="primary" onClick={onWrite}>
                        Write a comment
                    </Button>
                    <Button onClick={onSeeAll} aria-label={`See all (${total}) fan comments`}>
                        See all ({total})
                    </Button>
                </div>
            </div>
            <ul aria-labelledby={`${id}-title`} className={`grid gap-4 ${comments.length > 1 ? 'md:grid-cols-2' : ''}`}>
                {comments.map((c) => {
                    const tag = fanTag(match, c.fan_team_id)
                    const props = actions(c)
                    return (
                        <li key={c.id} className="min-w-0">
                            <Inset className="flex h-full gap-3 p-4">
                                <PlayerAvatar name={c.author_name} photoUrl={c.author_avatar} size="sm" />
                                <div className="flex min-w-0 flex-1 flex-col gap-2">
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                        <span className="min-w-0 text-sm font-semibold break-words text-fi-strong">{c.author_name}</span>
                                        <Pill tone={tag.tone}>{tag.label}</Pill>
                                        {c.hidden_reports != null && <HiddenPill reports={c.hidden_reports} />}
                                    </div>
                                    {/* At most 4 lines, so a long comment can't push the page down; the full list has all of it. */}
                                    <p
                                        lang={textLang(c.body)}
                                        className="mb-auto line-clamp-4 text-sm leading-relaxed break-words whitespace-pre-line text-fi-text"
                                    >
                                        {c.body}
                                    </p>
                                    <CommentActions
                                        {...props}
                                        comment={c}
                                        showWord
                                        onLike={() => {
                                            used.current = c.id
                                            return props.onLike()
                                        }}
                                    />
                                </div>
                            </Inset>
                        </li>
                    )
                })}
            </ul>
        </Card>
    )
}

export default TopComments
