import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchClubNews, fetchHomeNews, fetchNews, fetchStatus, forgetStatus } from './publicApi'

let api
const asked = () => api.mock.calls.map(([url]) => url.replace(/^.*\/api\/v1/, ''))
beforeEach(() => {
    forgetStatus()
    api = vi.fn(async () => new Response('{"demo":false,"news":true}'))
    vi.stubGlobal('fetch', api)
})
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

it('the status is asked for once a minute, however many parts of a page want it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    expect(await Promise.all([fetchStatus(), fetchStatus()])).toEqual([{ demo: false, news: true }, { demo: false, news: true }])
    await fetchStatus()
    expect(asked()).toEqual(['/status'])
    vi.setSystemTime(Date.now() + 61_000)
    await fetchStatus()
    expect(api).toHaveBeenCalledTimes(2)
    forgetStatus() // an admin has changed something
    await fetchStatus()
    expect(api).toHaveBeenCalledTimes(3)
})

it('a status that couldn’t be loaded is asked for again', async () => {
    api.mockRejectedValueOnce(new Error('down'))
    await expect(fetchStatus()).rejects.toThrow('down')
    expect(await fetchStatus()).toEqual({ demo: false, news: true })
})

it('the news’s addresses have only what is needed', async () => {
    await fetchHomeNews(undefined)
    await fetchHomeNews(65)
    await fetchNews('all', undefined, 1)
    await fetchNews('club', 65, 3)
    await fetchClubNews(81, 1)
    await fetchClubNews(81, 2)
    expect(asked()).toEqual(['/news/home', '/news/home?club=65', '/news', '/news?show=club&club=65&page=3', '/news/clubs/81', '/news/clubs/81?page=2'])
})
