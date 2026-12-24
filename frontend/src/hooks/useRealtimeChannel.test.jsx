// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useRealtimeChannel } from './useRealtimeChannel'

// Rejoining after failures is tested through the notifications, in RealtimeToasts.test.jsx.

const fakeSupabase = () => {
    const channels = []
    return {
        channels,
        channel: vi.fn((topic) => {
            const ch = {
                topic,
                on: vi.fn((_, changes, cb) => Object.assign(ch, { changes, cb })),
                subscribe: vi.fn((cb) => Object.assign(ch, { status: cb })),
            }
            channels.push(ch)
            return ch
        }),
        removeChannel: vi.fn(),
    }
}
const CHANGES = { event: 'INSERT', table: 'things', filter: 'owner=eq.1' }
const renderChannel = (supabase, topic, onChange) =>
    renderHook((p) => useRealtimeChannel(supabase, p.topic, { ...CHANGES }, p.onChange), { initialProps: { topic, onChange } })

afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
})

it('keeps its channel when only the handler changes, and calls the latest one', () => {
    const supabase = fakeSupabase()
    const [before, after] = [vi.fn(), vi.fn()]
    const { rerender } = renderChannel(supabase, 'things:1', before)
    rerender({ topic: 'things:1', onChange: after })
    expect(supabase.channels).toHaveLength(1)
    const [channel] = supabase.channels
    expect(channel.topic).toMatch(/^things:1:\d+$/)
    expect(channel.changes).toEqual({ ...CHANGES, schema: 'public' })
    const payload = { new: { id: 5 } }
    channel.cb(payload)
    expect(after).toHaveBeenCalledWith(payload)
    expect(before).not.toHaveBeenCalled()
})

it('replaces the channel for another topic, and removes it without one', () => {
    const supabase = fakeSupabase()
    const { rerender } = renderChannel(supabase, 'things:1', vi.fn())
    rerender({ topic: 'things:2', onChange: vi.fn() })
    expect(supabase.channels.map((c) => c.topic.replace(/:\d+$/, ''))).toEqual(['things:1', 'things:2'])
    expect(supabase.removeChannel).toHaveBeenLastCalledWith(supabase.channels[0])
    rerender({ topic: null, onChange: vi.fn() })
    expect(supabase.removeChannel).toHaveBeenLastCalledWith(supabase.channels[1])
    expect(supabase.channels).toHaveLength(2)
})

it('does nothing without a topic or without Realtime', () => {
    const supabase = fakeSupabase()
    renderChannel(supabase, null, vi.fn())
    expect(supabase.channel).not.toHaveBeenCalled()
    expect(() => renderChannel({}, 'things:1', vi.fn())).not.toThrow()
    expect(() => renderChannel(undefined, 'things:1', vi.fn())).not.toThrow()
})

it('two at once don’t disturb each other: one failing leaves the other joined', () => {
    vi.useFakeTimers()
    const supabase = fakeSupabase()
    renderChannel(supabase, 'things:1', vi.fn())
    renderChannel(supabase, 'things:2', vi.fn())
    const [first, second] = supabase.channels
    act(() => first.status('CHANNEL_ERROR'))
    act(() => vi.advanceTimersByTime(2000))
    expect(supabase.removeChannel.mock.calls).toEqual([[first]])
    expect(supabase.channels.map((c) => c.topic.split(':')[1])).toEqual(['1', '2', '1'])
    expect(supabase.removeChannel).not.toHaveBeenCalledWith(second)
})

it('joins again when the browser is back online, without waiting for the tab to change', () => {
    vi.useFakeTimers()
    const net = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const supabase = fakeSupabase()
    renderChannel(supabase, 'things:1', vi.fn())
    act(() => supabase.channels[0].status('CLOSED'))
    act(() => vi.advanceTimersByTime(60_000))
    expect(supabase.channels).toHaveLength(1)
    net.mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    act(() => vi.advanceTimersByTime(0))
    expect(supabase.channels).toHaveLength(2)
})

it('listens to several changes on one channel, and joins again only when they really differ', () => {
    const supabase = fakeSupabase()
    const list = () => [{ ...CHANGES }, { event: 'DELETE', table: 'things' }]
    const { rerender } = renderHook(({ changes }) => useRealtimeChannel(supabase, 'things:1', changes, vi.fn()), { initialProps: { changes: list() } })
    expect(supabase.channels[0].on.mock.calls.map(([, change]) => change)).toEqual([
        { ...CHANGES, schema: 'public' },
        { event: 'DELETE', table: 'things', schema: 'public' },
    ])
    rerender({ changes: list() })
    expect(supabase.channels).toHaveLength(1)
    rerender({ changes: list().slice(1) })
    expect(supabase.channels).toHaveLength(2)
})

it('reports a rejoin, not the first join', () => {
    vi.useFakeTimers()
    const supabase = fakeSupabase()
    const onRejoin = vi.fn()
    renderHook(() => useRealtimeChannel(supabase, 'things:1', CHANGES, vi.fn(), onRejoin))
    act(() => supabase.channels[0].status('SUBSCRIBED'))
    expect(onRejoin).not.toHaveBeenCalled()
    act(() => supabase.channels[0].status('TIMED_OUT'))
    act(() => vi.advanceTimersByTime(2000))
    expect(onRejoin).not.toHaveBeenCalled()
    act(() => supabase.channels[1].status('SUBSCRIBED'))
    expect(onRejoin).toHaveBeenCalledTimes(1)
})

it('reports a first join that needed more than one try: changes may have been missed', () => {
    vi.useFakeTimers()
    const supabase = fakeSupabase()
    const onRejoin = vi.fn()
    renderHook(() => useRealtimeChannel(supabase, 'things:1', CHANGES, vi.fn(), onRejoin))
    act(() => supabase.channels[0].status('CHANNEL_ERROR'))
    act(() => vi.advanceTimersByTime(2000))
    act(() => supabase.channels[1].status('SUBSCRIBED'))
    expect(onRejoin).toHaveBeenCalledTimes(1)
})
