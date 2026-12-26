import React, { useEffect, useId, useRef, useState } from 'react'
import { fanTag, rememberStripHeight, textLang } from '../../utils/comments'
import FanCard from '../fans/FanCard'
import { FanName, FanPhoto } from '../fans/FanName'
import { Button, Card, Eyebrow, Inset, Pill } from '../football/ui'
import ClubLogo from './ClubLogo'
import CommentActions from './CommentActions'
import HiddenPill from './HiddenPill'

/** "Top fan comments": the two most liked, under the score card. Like is the only action on them; the full list has the others. */
const TopComments = ({ comments, total, match, onLike, heading, onWrite, onSeeAll }) => {
    const id = useId()
    const used = useRef(null) // the comment whose like was pressed last
    const card = useRef(null)
    const [cardOf, setCardOf] = useState(null) // the comment whose author's fan card is open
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
                    return (
                        <li key={c.id} className="min-w-0">
                            <Inset className="flex h-full gap-3 p-4">
                                <FanPhoto onOpen={() => setCardOf(c.id)} name={c.author_name} photoUrl={c.author_avatar} size="sm" />
                                <div className="flex min-w-0 flex-1 flex-col gap-2">
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                        <FanName
                                            onOpen={() => setCardOf(c.id)}
                                            className="min-w-0 text-sm font-semibold break-words text-fi-strong has-[img]:pr-6"
                                        >
                                            {c.author_name}
                                            <ClubLogo id={c.author_club_id} />
                                        </FanName>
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
                                        comment={c}
                                        showWord
                                        onLike={() => {
                                            used.current = c.id
                                            return onLike(c)
                                        }}
                                    />
                                </div>
                            </Inset>
                        </li>
                    )
                })}
            </ul>
            {cardOf && <FanCard commentId={cardOf} onClose={() => setCardOf(null)} />}
        </Card>
    )
}

export default TopComments
