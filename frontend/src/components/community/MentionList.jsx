import React, { useEffect, useRef } from 'react'
import { textLang } from '../../utils/comments'
import ClubLogo from '../comments/ClubLogo'
import { PlayerAvatar } from '../football/ui'

/** The people who can be mentioned, above the message box. It has no focus itself: the box keeps it, and says which one is `active`. */
const MentionList = ({ id, people, active, note, onChoose }) => {
    const list = useRef(null)
    useEffect(() => {
        list.current?.children[active]?.scrollIntoView?.({ block: 'nearest' })
    }, [active, people])

    return (
        // Pressing it leaves the focus in the box, so a phone's keyboard stays open.
        <div
            onMouseDown={(e) => e.preventDefault()}
            className="absolute inset-x-0 bottom-full z-10 mb-1 max-h-[min(15rem,35dvh)] overflow-y-auto overscroll-contain rounded-xl border border-fi-border bg-fi-surface shadow-xl sm:max-w-sm"
        >
            {note ? (
                <p className="px-3 py-2.5 text-[13px] text-fi-muted">{note}</p>
            ) : (
                <ul ref={list} role="listbox" id={id} aria-label="People to mention" className="p-1">
                    {people.map((p, i) => (
                        <li
                            key={p.key}
                            id={`${id}-${i}`}
                            role="option"
                            aria-selected={i === active}
                            onClick={() => onChoose(p)}
                            className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 py-1 ${i === active ? 'bg-fi-accent/15' : 'hover:bg-fi-strong/[0.05]'}`}
                        >
                            <PlayerAvatar name={p.name} photoUrl={p.avatar} size="xs" />
                            <span lang={textLang(p.name)} className="min-w-0 text-sm font-semibold break-words text-fi-strong has-[img]:pr-6">
                                {p.name}
                                <ClubLogo id={p.club_id} />
                            </span>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    )
}

export default MentionList
