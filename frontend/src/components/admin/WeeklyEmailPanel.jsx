import React, { useLayoutEffect, useRef, useState } from 'react'
import { Mail, X } from 'lucide-react'
import { previewWeeklyEmail, setWeeklyEmail, testWeeklyEmail } from '../../services/dashboardApi'
import { Button, Inset, Switch } from '../football/ui'
import LocalTime from './LocalTime'
import { Panel, PanelState } from './Panel'

const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
const day = (iso) => DAY.format(new Date(`${iso}T00:00:00Z`)).replace(',', '')

const Tile = ({ label, value, caption }) => (
    <Inset className="px-4 py-3.5">
        <p className="text-sm text-fi-muted">{label}</p>
        <p className="mt-1 font-display text-[26px] leading-tight font-bold tabular-nums text-fi-strong">{value}</p>
        <p className="text-[13px] text-fi-muted">{caption}</p>
    </Inset>
)

/** The email in a frame that can run nothing and sends no form. */
const Preview = ({ mail, onClose }) => {
    const dialog = useRef(null)
    useLayoutEffect(() => {
        const box = dialog.current
        if (!box.open) box.showModal()
        return () => box.close()
    }, [])
    return (
        <dialog
            ref={dialog}
            role="dialog"
            aria-labelledby="email-preview"
            onClose={onClose}
            className="m-auto w-[calc(100vw-2rem)] max-w-[720px] overflow-hidden rounded-2xl border border-fi-border bg-fi-surface p-0 font-body text-fi-text shadow-2xl backdrop:bg-black/60"
        >
            <div className="flex h-[calc(100dvh-3rem)] flex-col">
                <div className="flex items-center gap-3 border-b border-fi-border py-2 pr-2 pl-5">
                    <h2 id="email-preview" className="min-w-0 flex-1 text-sm font-semibold wrap-break-word text-fi-strong">
                        {mail.subject}
                    </h2>
                    <button type="button" onClick={() => dialog.current.close()} aria-label="Close" className="grid size-11 shrink-0 place-items-center rounded-lg text-fi-muted hover:text-fi-strong">
                        <X className="size-5" aria-hidden="true" />
                    </button>
                </div>
                <iframe title="The email" sandbox="" srcDoc={mail.html} className="min-h-0 w-full flex-1 bg-white" />
            </div>
        </dialog>
    )
}

const Content = ({ data }) => {
    const [busy, setBusy] = useState(null) // 'test' or 'preview'
    const [said, setSaid] = useState(null)
    const [mail, setMail] = useState(null)

    const run = async (what, act) => {
        setBusy(what)
        setSaid(null)
        try {
            await act()
        } catch (error) {
            setSaid({ text: error?.message || 'That didn’t work. Please try again.', bad: true })
        } finally {
            setBusy(null)
        }
    }

    if (!data.sql) {
        return (
            <p role="alert" className="text-sm text-fi-draw">
                Not ready: run {data.file} in Supabase. Until then nobody is asked and nothing is sent.
            </p>
        )
    }
    return (
        <>
            {data.problem && (
                <p role="alert" className="text-sm leading-relaxed text-fi-loss">
                    {data.problem.text} It tries again <LocalTime iso={data.problem.until} />.
                </p>
            )}
            <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4">
                <Tile label="Get it" value={(data.weekly + data.monthly).toLocaleString()} caption={`${data.weekly} weekly, ${data.monthly} monthly`} />
                <Tile label={data.monday === new Date().toISOString().slice(0, 10) ? 'Today' : 'Last Monday'} value={`${data.sent} sent`} caption={`${data.no_news} had no news, ${data.failed} failed, ${data.unknown} unknown`} />
                <Tile label="Unsubscribed" value={data.unsubscribed.toLocaleString()} caption="in the last 30 days" />
                <Tile label="Emails in 24 hours" value={`${data.day} of ${data.most}`} caption="60 more stay free for sign-ups" />
            </div>
            <div className="flex flex-wrap items-center gap-3 border-t border-fi-border pt-4">
                <Button variant="primary" disabled={busy !== null} onClick={() => run('test', async () => (await testWeeklyEmail(), setSaid({ text: 'Sent to your own address. It should be there in a minute.' })))}>
                    {busy === 'test' ? 'Sending…' : 'Send me a test'}
                </Button>
                <Button disabled={busy !== null} onClick={() => run('preview', async () => setMail(await previewWeeklyEmail()))}>
                    {busy === 'preview' ? 'Loading…' : 'See the email'}
                </Button>
                <p className="min-w-0 flex-1 basis-56 text-sm text-fi-muted">If more than {data.most} are due, the rest go out on the next days, until Friday.</p>
            </div>
            <p role="status" className={`text-sm empty:hidden ${said?.bad ? 'text-fi-loss' : 'text-fi-win'}`}>
                {said?.text}
            </p>
            {mail && <Preview mail={mail} onClose={() => setMail(null)} />}
        </>
    )
}

/** Admin panel: the weekly email. `query`: the useApi query of GET /admin/weekly-email. Nothing without the key on the server. */
const WeeklyEmailPanel = ({ query, onChanged }) => {
    const { data } = query
    const [saved, setSaved] = useState(null) // { data, on } until the new answer is there
    const [error, setError] = useState('')
    if (data ? !data.ready : !query.error) return null // also while it isn’t known yet, so that nothing appears for a moment
    const on = saved && saved.data === data ? saved.on : data?.on

    const change = async (to) => {
        setSaved({ data, on: to })
        setError('')
        try {
            await setWeeklyEmail(to)
            onChanged?.()
        } catch (failure) {
            setSaved(null)
            setError(failure?.message || 'Couldn’t save. Please try again.')
        }
    }

    return (
        <Panel
            icon={Mail}
            title="Weekly email"
            subtitle={data && (on ? `Next: ${day(data.next)}, 08:00 where each person is` : 'Switched off: nobody is asked and nothing is sent')}
            right={data?.sql && <Switch checked={on} onChange={change} label="Weekly email" />}
        >
            {error && (
                <p role="alert" className="text-sm text-fi-loss">
                    {error}
                </p>
            )}
            <PanelState query={query} label="the weekly email">
                {(loaded) => <Content data={loaded} />}
            </PanelState>
        </Panel>
    )
}

export default WeeklyEmailPanel
