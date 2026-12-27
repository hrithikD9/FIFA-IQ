import { createElement } from 'react'
import { render as show } from '@testing-library/react'
import { beforeEach, vi } from 'vitest'
import { ConfirmContext } from '../components/confirm-context'

// Stands in for the box that asks before something is done, and answers at once. The box itself: ConfirmBox.test.jsx.

/** Gets each question as one sentence, title and text; returns the answer. */
export const confirm = vi.fn()
/** The same questions as they are. */
export const asked = []

beforeEach(() => {
    asked.length = 0
    confirm.mockReset().mockReturnValue(true)
})

const open = (question) => {
    asked.push(question)
    return { answer: Promise.resolve(confirm([question.title, question.text].filter(Boolean).join(' '))), outdate: () => {} }
}
const Confirming = ({ children }) => createElement(ConfirmContext.Provider, { value: open }, children)

export const render = (ui) => show(ui, { wrapper: Confirming })
