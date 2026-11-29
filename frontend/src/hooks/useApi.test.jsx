// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useApi } from './useApi'

describe('useApi', () => {
    it('loads data for a key', async () => {
        const { result } = renderHook(() => useApi('a', async () => 42))
        expect(result.current.loading).toBe(true)
        await waitFor(() => expect(result.current.data).toBe(42))
        expect(result.current.loading).toBe(false)
        expect(result.current.error).toBeNull()
    })

    it('exposes errors', async () => {
        const { result } = renderHook(() => useApi('a', async () => Promise.reject(new Error('boom'))))
        await waitFor(() => expect(result.current.error?.message).toBe('boom'))
        expect(result.current.data).toBeNull()
    })

    it('skips loading when the key is null', () => {
        const loader = vi.fn()
        const { result } = renderHook(() => useApi(null, loader))
        expect(loader).not.toHaveBeenCalled()
        expect(result.current.loading).toBe(false)
    })

    it('never shows data from a previous key', async () => {
        let resolveFirst
        const loader = vi.fn((signal) =>
            signal && loader.mock.calls.length === 1 ? new Promise((r) => (resolveFirst = r)) : Promise.resolve('second'),
        )
        const { result, rerender } = renderHook(({ k }) => useApi(k, loader), { initialProps: { k: 'one' } })
        rerender({ k: 'two' })
        await waitFor(() => expect(result.current.data).toBe('second'))
        await act(async () => resolveFirst('first')) // late response for the old key is ignored
        expect(result.current.data).toBe('second')
    })

    it('reload keeps old data visible while loading', async () => {
        let n = 0
        const { result } = renderHook(() => useApi('a', async () => ++n))
        await waitFor(() => expect(result.current.data).toBe(1))
        act(() => result.current.reload())
        expect(result.current.data).toBe(1)
        expect(result.current.loading).toBe(true)
        await waitFor(() => expect(result.current.data).toBe(2))
    })
})
