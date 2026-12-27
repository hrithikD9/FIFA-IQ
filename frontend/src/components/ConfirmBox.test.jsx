// @vitest-environment jsdom
import React, { useState } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { BrowserRouter, useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tourBlocker } from '../utils/tour'
import CommentActions from './comments/CommentActions'
import MuteControls from './comments/MuteControls'
import RoomTools from './community/RoomTools'
import { ConfirmProvider } from './ConfirmBox'
import { useConfirm } from './useConfirm'

vi.mock('../services/commentsApi', () => ({ changeMute: vi.fn(), endMute: vi.fn(), muteAuthor: vi.fn() }))
vi.mock('../services/communityApi', () => ({ muteMessageAuthor: vi.fn(), setRoomState: vi.fn(async () => {}) }))
const { setRoomState } = await import('../services/communityApi')
const { muteAuthor } = await import('../services/commentsApi')

const proto = window.HTMLDialogElement.prototype
let time
beforeEach(() => {
    vi.clearAllMocks()
    time = 10_000
    vi.spyOn(performance, 'now').mockImplementation(() => time)
    window.history.replaceState(null, '', '/page')
    proto.showModal = function () {
        this.open = true
    }
    proto.close = function () {
        if (!this.open) return
        this.open = false
        this.dispatchEvent(new Event('close'))
    }
})
afterEach(() => {
    vi.restoreAllMocks()
    delete proto.showModal
    delete proto.close
})

const box = () => screen.queryByRole('alertdialog')
const button = (name) => within(box()).getByRole('button', { name })
const buttons = () => within(box()).getAllByRole('button').map((b) => b.textContent)
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20))) // the browser goes back in its own time
/** As with the keyboard; `detail: 1` is a tap. */
const press = async (el, init) => {
    fireEvent.click(el, init)
    await settle()
}
const later = () => (time += 1000)

const QUESTION = { title: 'Delete “বার্তা”?', text: 'This can’t be undone.', action: 'Delete', danger: true }
let moves
const Place = () => {
    const { pathname } = useLocation()
    moves.push(pathname)
    return null
}
const Asker = ({ question = QUESTION, act: action, children = 'Open' }) => {
    const ask = useConfirm((about) => (typeof question === 'function' ? question(about) : question))
    return <button onClick={async () => action(await ask('x'))}>{children}</button>
}
const show = (children) => {
    moves = []
    const tree = (inside) => (
        <BrowserRouter>
            <ConfirmProvider>
                <Place />
                <main>{inside}</main>
            </ConfirmProvider>
        </BrowserRouter>
    )
    const view = render(tree(children))
    return { ...view, update: (next) => view.rerender(tree(next)) }
}
const opener = () => screen.getByRole('button', { name: 'Open' })

describe('the box', () => {
    it('says what it is about, starts on Cancel, and does it only after the other button', async () => {
        const action = vi.fn()
        show(<Asker act={action} />)
        opener().focus()
        await press(opener())
        expect(box().getAttribute('aria-labelledby')).toBe(screen.getByRole('heading', { name: 'Delete “বার্তা”?' }).id)
        expect(document.getElementById(box().getAttribute('aria-describedby')).textContent).toBe('This can’t be undone.')
        expect(screen.getByRole('heading').lang).toBe('bn')
        expect(buttons()).toEqual(['Cancel', 'Delete'])
        expect(document.activeElement).toBe(button('Cancel'))
        expect(button('Delete').className).toContain('text-fi-loss!')
        expect(tourBlocker()).toBe(box()) // a tour and what the page opens by itself wait for it
        expect(action).not.toHaveBeenCalled()
        await press(button('Delete'))
        expect([action.mock.calls, box(), document.activeElement]).toEqual([[[true]], null, opener()])
    })

    it('without a text, and not red', async () => {
        show(<Asker act={vi.fn()} question={{ title: 'Send to everyone?', action: 'Send' }} />)
        await press(opener())
        expect([box().hasAttribute('aria-describedby'), button('Send').className.includes('fi-loss'), button('Send').className.includes('bg-fi-accent')]).toEqual([false, false, true])
    })

    it.each([
        ['Cancel', () => fireEvent.click(button('Cancel'))],
        ['Escape', () => box().close()], // what the browser does with it
        ['a tap beside it', () => fireEvent.click(box())],
        ['Back', () => window.history.back()],
    ])('%s means Cancel, and the page and its history are as before', async (_, leave) => {
        const action = vi.fn()
        window.history.pushState(null, '', '/before')
        window.history.pushState(null, '', '/page')
        const { length } = window.history
        show(<Asker act={action} />)
        opener().focus()
        await press(opener())
        expect([window.location.pathname, window.history.length]).toEqual(['/page', length + 1])
        leave()
        await settle()
        expect([action.mock.calls, box(), document.activeElement]).toEqual([[[false]], null, opener()])
        expect([window.location.pathname, window.history.state?.confirming, moves]).toEqual(['/page', undefined, ['/page']]) // the router heard nothing
        window.history.back()
        await settle()
        expect(window.location.pathname).toBe('/before')
    })

    it('Back is not a move for the router, also after a link was followed', async () => {
        let type
        const Link = () => {
            const navigate = useNavigate()
            type = useNavigationType()
            return <button onClick={() => navigate('/next')}>Go</button>
        }
        const done = vi.fn()
        show(
            <>
                <Link />
                <Asker act={done} />
            </>,
        )
        await press(screen.getByRole('button', { name: 'Go' }))
        await press(opener())
        window.history.back()
        await settle()
        expect([box(), done.mock.calls, window.location.pathname, type, moves]).toEqual([null, [[false]], '/next', 'PUSH', ['/page', '/next']])
    })

    it('a tap in the box, on its text, is no answer', async () => {
        show(<Asker act={vi.fn()} />)
        await press(opener())
        await press(screen.getByText('This can’t be undone.'))
        expect(box()).toBeTruthy()
    })

    it('Escape is for this box only, and Enter that is still held down answers nothing', async () => {
        const outside = vi.fn()
        document.addEventListener('keydown', outside)
        show(<Asker act={vi.fn()} />)
        await press(opener())
        fireEvent.keyDown(button('Cancel'), { key: 'Escape' })
        expect(outside).not.toHaveBeenCalled()
        expect([fireEvent.keyDown(button('Cancel'), { key: 'Enter', repeat: true }), fireEvent.keyDown(button('Cancel'), { key: 'Enter' })]).toEqual([false, true])
        document.removeEventListener('keydown', outside)
    })
})

describe('the page goes on', () => {
    it('a double tap: the second one opens, answers and does nothing', async () => {
        const action = vi.fn()
        show(<Asker act={action} />)
        fireEvent.click(opener(), { detail: 1 })
        fireEvent.click(opener(), { detail: 2 })
        await settle()
        expect(screen.getAllByRole('alertdialog')).toHaveLength(1)
        time += 200
        await press(button('Delete'), { detail: 2 })
        await press(box(), { detail: 2 })
        expect([Boolean(box()), action.mock.calls.length]).toEqual([true, 0])
        later()
        const yes = button('Delete')
        fireEvent.click(yes, { detail: 1 })
        fireEvent.click(yes, { detail: 2 })
        await settle()
        expect(action.mock.calls).toEqual([[true]])
        time += 200
        await press(opener(), { detail: 2 }) // it is behind the box
        expect([box(), action.mock.calls.length]).toEqual([null, 1])
        later()
        await press(opener(), { detail: 1 })
        expect(box()).toBeTruthy()
    })

    it('one box at a time: asking for something else meanwhile is a Cancel', async () => {
        const [first, second] = [vi.fn(), vi.fn()]
        show(<><Asker act={first} /><Asker act={second}>Other</Asker></>)
        await press(opener())
        await press(screen.getByRole('button', { name: 'Other' }))
        expect([second.mock.calls, first.mock.calls.length]).toEqual([[[false]], 0])
        await press(button('Delete'))
        expect(first.mock.calls).toEqual([[true]])
    })

    it.each([
        ['another question now', { ...QUESTION, title: 'Delete it and its 2 replies?' }],
        ['something else it depends on', { ...QUESTION, about: 'new text' }],
        ['nothing to ask any more', null],
    ])('%s: it says so and can only be closed', async (_, question) => {
        const action = vi.fn()
        const { update } = show(<Asker act={action} />)
        opener().focus()
        await press(opener())
        update(<Asker act={action} />) // rendered again, but the same
        expect(buttons()).toEqual(['Cancel', 'Delete'])
        update(<Asker act={action} question={question} />)
        expect([screen.getByRole('heading').textContent, buttons(), document.activeElement]).toEqual(['This has changed', ['Close'], button('Close')])
        expect(within(box()).getByText('It changed while this box was open. Nothing was done, please look again.').closest('[aria-live]')).toBeTruthy()
        await press(button('Close'))
        expect([action.mock.calls, box(), document.activeElement]).toEqual([[[false]], null, opener()])
    })

    it('what it is about is gone: the same, and the focus goes to what is left around it', async () => {
        const action = vi.fn()
        const list = (there) => <ul tabIndex={-1} aria-label="Messages">{there && <li><Asker act={action} /></li>}</ul>
        const { update } = show(list(true))
        opener().focus()
        await press(opener())
        update(list(false))
        expect([screen.getByRole('heading').textContent, buttons()]).toEqual(['This isn’t on the page any more', ['Close']])
        await press(button('Close'))
        expect([action.mock.calls, document.activeElement]).toEqual([[[false]], screen.getByRole('list')])
    })

    it('or to the page itself', async () => {
        const { update } = show(<div><Asker act={vi.fn()} /></div>)
        await press(opener())
        update(<p>Empty</p>)
        await press(button('Close'))
        const main = screen.getByRole('main')
        expect(document.activeElement).toBe(main)
        act(() => main.blur())
        expect(main.hasAttribute('tabindex')).toBe(false)
    })

    it('Safari doesn’t focus a tapped button: the focus still returns to it', async () => {
        show(<Asker act={vi.fn()} />)
        await press(opener())
        await press(button('Cancel'))
        expect(document.activeElement).toBe(opener())
    })

    it('above another open box: only this one closes, also with Back', async () => {
        const closed = vi.fn()
        const Card = () => {
            const [open] = useState(true)
            return (
                <dialog ref={(el) => el && !el.open && el.showModal()} aria-label="Fan card" onClose={closed} open={open || undefined}>
                    <Asker act={vi.fn()} />
                </dialog>
            )
        }
        show(<Card />)
        for (const leave of [() => box().close(), () => window.history.back(), () => fireEvent.click(box())]) {
            await press(opener())
            leave()
            await settle()
            expect([box(), closed.mock.calls.length, Boolean(screen.getByRole('dialog', { name: 'Fan card' }))]).toEqual([null, 0, true])
        }
    })
})

describe('what can change while it is open', () => {
    const comment = { id: 1, body: 'Hi', author_name: 'Fan 1', is_mine: false, like_count: 0, reply_count: 0, author_mute: null }
    const heading = () => screen.getByRole('heading').textContent

    it('a comment: a new reply, another text, or no moderator any more', async () => {
        const onRemove = vi.fn()
        const row = (more, canModerate = true) => <CommentActions comment={{ ...comment, ...more }} canModerate={canModerate} onLike={vi.fn()} onReport={vi.fn()} onRemove={onRemove} />
        const { update } = show(row())
        for (const changed of [row({ reply_count: 1 }), row({ body: 'Hi all' }), row({}, false)]) {
            await press(screen.getByRole('button', { name: 'Remove comment by Fan 1' }))
            expect(heading()).toBe('Remove this comment for everyone?')
            update(row({ like_count: 4 })) // no matter
            expect(heading()).toBe('Remove this comment for everyone?')
            update(changed)
            expect(heading()).toBe('This has changed')
            await press(button('Close'))
            update(row())
        }
        expect(onRemove).not.toHaveBeenCalled()
    })

    it('a mute: another moderator was faster', async () => {
        const row = (mute) => <MuteControls name="Fan 1" mute={mute} commentId={1} onChanged={vi.fn()} />
        const { update } = show(row(null))
        await press(screen.getByRole('button', { name: 'Mute Fan 1' }))
        await press(screen.getByRole('button', { name: '1 hour' }))
        update(row({ id: 1, muted_until: new Date(Date.now() + 3_600_000).toISOString() }))
        expect(heading()).toBe('This has changed')
        await press(button('Close'))
        expect(muteAuthor).not.toHaveBeenCalled()
        expect(document.activeElement).toBe(screen.getByRole('main')) // the lengths are gone
    })

    it('a room: closed by an admin meanwhile. The button says nothing about it before the answer', async () => {
        const row = (state) => <RoomTools id={2} name="Barça" state={state} isAdmin={false} onChanged={vi.fn()} />
        const { update } = show(row('open'))
        await press(screen.getByRole('button', { name: 'Make read-only' }))
        expect(screen.getAllByRole('button', { name: 'Make read-only' })).toHaveLength(2)
        update(row('closed'))
        expect(heading()).toBe('This has changed')
        await press(button('Close'))
        expect(setRoomState).not.toHaveBeenCalled()
        update(row('open'))
        await press(screen.getByRole('button', { name: 'Make read-only' }))
        await press(button('Make read-only'))
        expect(setRoomState.mock.calls).toEqual([[2, 'read_only']])
    })
})
