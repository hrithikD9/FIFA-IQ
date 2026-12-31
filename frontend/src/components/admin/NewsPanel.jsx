import React, { useState } from 'react'
import { Newspaper } from 'lucide-react'
import { hideHeadline, loadNews, setNews } from '../../services/dashboardApi'
import { forgetStatus } from '../../services/publicApi'
import { Button, EmptyState, Inset, Switch } from '../football/ui'
import NewTab from '../news/NewTab'
import { TOPICS } from '../news/topics'
import { useConfirm } from '../useConfirm'
import LocalTime from './LocalTime'
import { Panel, PanelState } from './Panel'

const Source = ({ source }) => (
    <Inset className="flex flex-col gap-1 px-4 py-3.5 text-sm">
        <p className="font-semibold text-fi-strong">{source.name}</p>
        <p className="text-fi-muted">
            {source.at ? (
                <>
                    Last answer <LocalTime iso={source.at} />: {source.headlines} headline{source.headlines === 1 ? '' : 's'}
                    {source.left_out > 0 && `, ${source.left_out} more couldn’t be used`}
                </>
            ) : (
                'No answer since the server started'
            )}
        </p>
        {source.zone && <p className="text-fi-muted">Its times say EST, but only fit {source.zone}. They are read that way.</p>}
        {source.problem && (
            <p role="alert" className="text-fi-loss">
                {source.problem}
            </p>
        )}
    </Inset>
)

const Content = ({ data, on, hidden, onHide, onLoaded }) => {
    const [busy, setBusy] = useState(null) // 'load' or a headline's id
    const [said, setSaid] = useState(null) // { text, bad }
    const ask = useConfirm((item) => ({ title: 'Hide this headline?', text: `“${item.title}” Nobody sees it any more. You can’t undo this.`, action: 'Hide headline', danger: true }))
    const latest = data.latest.filter((item) => !hidden.has(item.id))

    const run = async (what, act, done) => {
        setBusy(what)
        setSaid(null)
        try {
            await act()
            setSaid({ text: done })
        } catch (error) {
            setSaid({ text: error?.message || 'That didn’t work. Please try again.', bad: true })
        } finally {
            setBusy(null)
        }
    }
    const hide = async (item) => {
        if (!(await ask(item))) return
        await run(item.id, async () => (await hideHeadline(item.id), onHide(item.id)), 'Hidden.')
    }

    return (
        <>
            {data.sources.map((source) => (
                <Source key={source.name} source={source} />
            ))}
            <div className="flex flex-wrap items-center gap-3">
                <Button disabled={busy !== null} onClick={() => run('load', async () => (await loadNews(), onLoaded?.()), 'ESPN was asked again. Its answer is above.')}>
                    {busy === 'load' ? 'Loading…' : 'Load now'}
                </Button>
                <p className="min-w-0 flex-1 basis-56 text-sm text-fi-muted">{on ? 'It also loads by itself, about every 15 minutes.' : 'While News is off, it loads only when you press this.'}</p>
            </div>
            <p role="status" className={`text-sm empty:hidden ${said?.bad ? 'text-fi-loss' : 'text-fi-win'}`}>
                {said?.text}
            </p>
            {latest.length ? (
                <>
                    <h3 className="text-sm font-semibold text-fi-strong">
                        The latest {latest.length} of {data.shown}
                    </h3>
                    <ul aria-label="Latest headlines" className="border-b border-fi-border">
                        {latest.map((item) => (
                            <li key={item.id} className="flex items-center gap-4 border-t border-fi-border py-3">
                                <div className="min-w-0 flex-1">
                                    <NewTab to={item.url} className="font-semibold break-words text-fi-strong hover:underline hover:underline-offset-4">
                                        {item.title}
                                    </NewTab>
                                    <p className="mt-0.5 text-[13px] text-fi-muted">
                                        {item.source} · <LocalTime iso={item.at} fallback="Age not known" />
                                        {[TOPICS[item.topic] ?? 'No topic', ...item.clubs].map((word) => ` · ${word}`)}
                                    </p>
                                </div>
                                <Button aria-label={`Hide: ${item.title}`} disabled={busy !== null} onClick={() => hide(item)}>
                                    {busy === item.id ? 'Hiding…' : 'Hide'}
                                </Button>
                            </li>
                        ))}
                    </ul>
                </>
            ) : (
                <EmptyState title="No headlines yet" />
            )}
        </>
    )
}

/** Admin panel: News. `query`: the useApi query of GET /admin/news. Nothing in demo mode. */
const NewsPanel = ({ query, onChanged }) => {
    const { data } = query
    const [saved, setSaved] = useState(null) // { data, on } until the new answer is there
    const [hidden, setHidden] = useState(() => new Set()) // hidden here, until the new answer is there
    const [error, setError] = useState('')
    if (data ? !data.ready : !query.error) return null // also while it isn’t known yet, so that nothing appears for a moment
    const on = saved && saved.data === data ? saved.on : data?.on

    const change = async (to) => {
        setSaved({ data, on: to })
        setError('')
        try {
            await setNews(to)
            forgetStatus()
            onChanged?.()
        } catch (failure) {
            setSaved(null)
            setError(failure?.message || 'Couldn’t save. Please try again.')
        }
    }

    return (
        <Panel
            icon={Newspaper}
            title="News"
            subtitle={data && (on ? 'Everyone sees it, also without an account' : 'Switched off: only you see the headlines, here')}
            right={data && <Switch checked={on} onChange={change} label="News" />}
        >
            {error && (
                <p role="alert" className="text-sm text-fi-loss">
                    {error}
                </p>
            )}
            <PanelState query={query} label="the news">
                {(loaded) => (
                    <Content
                        data={loaded}
                        on={on}
                        hidden={hidden}
                        onLoaded={query.reload}
                        onHide={(id) => {
                            setHidden(new Set([...hidden, id]))
                            onChanged?.()
                        }}
                    />
                )}
            </PanelState>
        </Panel>
    )
}

export default NewsPanel
