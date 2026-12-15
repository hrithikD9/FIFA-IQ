import React from 'react'

/** You vs the model, scored only on the matches you picked (the fair comparison). */
const HeadToHead = ({ duel }) =>
    duel?.matches ? (
        <p className="text-sm text-fi-text">
            <span className="font-semibold text-fi-strong">You vs the model</span> on the {duel.matches}{' '}
            {duel.matches === 1 ? 'match' : 'matches'} you picked: you {duel.you} points, the model {duel.model}.
        </p>
    ) : (
        <p className="text-sm text-fi-muted">You vs the model appears once one of your picks is graded.</p>
    )

export default HeadToHead
