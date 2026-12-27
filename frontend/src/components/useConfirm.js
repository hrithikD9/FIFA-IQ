import { useCallback, useContext, useEffect, useRef } from 'react'
import { ConfirmContext } from './confirm-context'

/**
 * Asks before something is done: `if (!(await ask(about))) return`.
 *
 * `questionFor(about)` gives the question for how things are now: { title, text, action, danger }, with `action` the word on the button and
 * `danger` for a red one; `text` is optional. It gives null if there is nothing to ask (any more). The page goes on while the box is
 * open, unlike with window.confirm, so this is worked out again each time the component renders: if the answer is another one, or the
 * component is gone, the box says so and nothing can be confirmed. `about` in the question isn't shown, only compared: put in it what
 * else must not have changed.
 */
export const useConfirm = (questionFor) => {
    const open = useContext(ConfirmContext)
    const latest = useRef(questionFor)
    const asked = useRef(null) // while the box is open: { about, as, outdate }

    useEffect(() => {
        latest.current = questionFor
        const { about, as, outdate } = asked.current ?? {}
        if (asked.current && JSON.stringify(questionFor(about)) !== as) outdate('changed')
    })
    useEffect(() => () => asked.current?.outdate('gone'), [])

    return useCallback(
        async (about) => {
            const question = latest.current(about)
            const box = question && open(question)
            if (!box) return false
            asked.current = { about, as: JSON.stringify(question), outdate: box.outdate }
            const yes = await box.answer
            asked.current = null
            return yes
        },
        [open],
    )
}
