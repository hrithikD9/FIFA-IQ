// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useRoomChannel } from './useRoomChannel'

let supabase, handlers, n = 0
beforeEach(() => {
    vi.useFakeTimers()
    const channels = []
    supabase = {
        channels,
        realtime: { setAuth: vi.fn(async () => {}) },
        channel: vi.fn((topic, options) => {
            const ch = { topic, options, events: {}, on: vi.fn((_, { event }, cb) => Object.assign(ch, { events: { ...ch.events, [event]: cb } })), subscribe: vi.fn((cb) => Object.assign(ch, { status: cb })) }
            channels.push(ch)
            return ch
        }),
        removeChannel: vi.fn(async () => 'ok'),
    }
    handlers = { onJoined: vi.fn(), onUpdate: vi.fn(), onMoved: vi.fn(), onRetry: vi.fn() }
    n += 1 // topics are remembered between tests
})
afterEach(() => vi.useRealTimers())

const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const open = async (topic = `room:${n}`) => {
    const hook = renderHook((p) => useRoomChannel(supabase, p.topic, handlers), { initialProps: { topic } })
    await wait()
    return hook
}
const says = (state, i = -1) => act(() => supabase.channels.at(i).status(state))

it('joins the private channel, signed in first, and passes its events on', async () => {
    const { result } = await open()
    const [ch] = supabase.channels
    expect([ch.topic, ch.options]).toEqual([`room:${n}`, { config: { private: true } }])
    expect(supabase.realtime.setAuth.mock.invocationCallOrder[0]).toBeLessThan(ch.subscribe.mock.invocationCallOrder[0])
    expect(result.current).toBe('connecting')
    says('SUBSCRIBED')
    expect(result.current).toBe('live')
    expect(handlers.onJoined).toHaveBeenCalledTimes(1)
    ch.events.update({ payload: { messages: [1], removed: [] } })
    ch.events.moved({ payload: {} })
    expect(handlers.onUpdate).toHaveBeenCalledWith({ messages: [1], removed: [] })
    expect(handlers.onMoved).toHaveBeenCalledTimes(1)
})

it('listens to one channel at a time, and to none without a topic', async () => {
    const { result, rerender, unmount } = await open(`room:${n}a`)
    says('SUBSCRIBED')
    rerender({ topic: `room:${n}b` })
    await wait()
    expect(supabase.removeChannel).toHaveBeenLastCalledWith(supabase.channels[0])
    expect(result.current).toBe('connecting')
    supabase.channels[0].events.update({ payload: {} }) // late
    says('CLOSED', 0)
    expect(handlers.onUpdate).not.toHaveBeenCalled()
    expect(supabase.channels).toHaveLength(2)
    rerender({ topic: null })
    expect(result.current).toBeNull()
    expect(supabase.removeChannel).toHaveBeenCalledTimes(2)
    unmount()
    await wait(600_000)
    expect(supabase.channels).toHaveLength(2)
})

it.each(['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'])('after %s it asks where the room is and joins again, each time later', async (state) => {
    const { result } = await open()
    says(state)
    expect(result.current).toBe('off')
    await wait(1900)
    expect(supabase.channels).toHaveLength(1)
    await wait(200)
    expect(supabase.channels).toHaveLength(2)
    expect(handlers.onRetry).toHaveBeenCalledTimes(1)
    says(state)
    await wait(3900)
    expect(supabase.channels).toHaveLength(2)
    await wait(200)
    expect(supabase.channels).toHaveLength(3)
    says('SUBSCRIBED')
    expect([result.current, handlers.onJoined.mock.calls.length]).toEqual(['live', 1])
})

it('waits until the old channel with this name is gone: supabase-js would return it again', async () => {
    let gone
    supabase.removeChannel.mockImplementation(() => new Promise((resolve) => (gone = resolve)))
    const first = await open()
    says('SUBSCRIBED')
    first.unmount()
    await open()
    expect(supabase.channels).toHaveLength(1)
    gone('ok')
    await wait()
    expect(supabase.channels).toHaveLength(2)
})

it('doesn’t join when it is unmounted before that, or in a hidden tab after a failure', async () => {
    const { unmount } = renderHook(() => useRoomChannel(supabase, `room:${n}`, handlers))
    unmount()
    await wait()
    expect(supabase.channels).toHaveLength(0)

    await open()
    const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    says('CHANNEL_ERROR')
    await wait(60_000)
    expect(supabase.channels).toHaveLength(1)
    visible.mockRestore()
    document.dispatchEvent(new Event('visibilitychange'))
    await wait()
    expect(supabase.channels).toHaveLength(2)
})
