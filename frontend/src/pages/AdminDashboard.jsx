import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { Activity, AlertTriangle, CheckCircle2, FlaskConical, RefreshCw, Server, Trophy } from 'lucide-react'
import CommunityPanel from '../components/admin/CommunityPanel'
import DailyBars from '../components/admin/DailyBars'
import HiddenProfiles from '../components/admin/HiddenProfiles'
import JobsList from '../components/admin/JobsList'
import LeagueSummary from '../components/admin/LeagueSummary'
import LocalTime from '../components/admin/LocalTime'
import ModerationLog from '../components/admin/ModerationLog'
import MutedUsers from '../components/admin/MutedUsers'
import NewsPanel from '../components/admin/NewsPanel'
import { Panel, PanelState } from '../components/admin/Panel'
import PushPanel from '../components/admin/PushPanel'
import ReportedComments from '../components/admin/ReportedComments'
import ReportedMessages from '../components/admin/ReportedMessages'
import RequestedCommunities from '../components/admin/RequestedCommunities'
import SendNotice from '../components/admin/SendNotice'
import UsersTable from '../components/admin/UsersTable'
import WeeklyEmailPanel from '../components/admin/WeeklyEmailPanel'
import ProbabilitySplit from '../components/football/ProbabilitySplit'
import { Button, Card, EmptyState, ErrorState, Inset, Nation, Pill, Skeleton } from '../components/football/ui'
import { useApi } from '../hooks/useApi'
import { useFreshApi } from '../hooks/useFreshApi'
import { fetchHiddenProfiles, fetchMutes, fetchReportedComments } from '../services/commentsApi'
import { fetchCommunity, fetchCommunityRequests, fetchReportedMessages } from '../services/communityApi'
import { fetchAdminJobs, fetchAdminLeague, fetchAdminOverview, fetchAdminUsers, fetchApiUsage, fetchModerationLog, fetchNewsPanel, fetchPush, fetchWeeklyEmailPanel } from '../services/dashboardApi'
import { fetchModelCheck } from '../services/predictionApi'
import { fetchModelSummary } from '../services/publicApi'
import { pct0 } from '../utils/football'
import { calendarDate } from '../utils/time'
import { usePageTitle } from '../hooks/usePageTitle'

const Kpi = ({ label, value, caption, tone = 'text-fi-strong' }) => (
    <Card className="flex min-h-28 flex-col justify-between gap-1 p-4">
        <p className="text-[13px] text-fi-muted">{label}</p>
        <p className={`font-display text-3xl font-bold tabular-nums ${tone}`}>{value}</p>
        <p className="text-xs text-fi-muted">{caption}</p>
    </Card>
)

const num = (n) => (n == null ? '—' : n.toLocaleString())

const ApiHealth = ({ data }) => {
    const { providers, recent_errors: errors } = data
    if (!providers.length) return <EmptyState title="No provider requests in the last 24 hours" />

    return (
        <div className="flex flex-col gap-4">
            {providers.map((p) => {
                const errorRate = p.requests_24h ? p.errors_24h / p.requests_24h : 0
                const healthy = errorRate < 0.1
                return (
                    <Inset key={p.provider} className="flex flex-col gap-4 p-4">
                        <div className="flex items-center justify-between gap-2">
                            <p className="font-semibold text-fi-strong">{p.provider}</p>
                            <Pill tone={healthy ? 'win' : 'draw'}>
                                {healthy ? (
                                    <CheckCircle2 className="size-3.5" aria-hidden="true" />
                                ) : (
                                    <AlertTriangle className="size-3.5" aria-hidden="true" />
                                )}
                                {healthy ? 'Healthy' : 'Degraded'}
                            </Pill>
                        </div>
                        <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4 xl:grid-cols-2">
                            {[
                                ['Requests', num(p.requests_24h)],
                                ['Errors', `${num(p.errors_24h)} (${Math.round(errorRate * 100)}%)`],
                                ['Rate-limited', num(p.rate_limited_24h)],
                                ['Avg latency', p.avg_latency_ms != null ? `${num(p.avg_latency_ms)} ms` : '—'],
                            ].map(([k, v]) => (
                                <div key={k}>
                                    <dt className="text-xs text-fi-muted">{k}</dt>
                                    <dd className="font-semibold tabular-nums text-fi-strong">{v}</dd>
                                </div>
                            ))}
                        </dl>
                        <p className="text-xs text-fi-muted">
                            Last request <LocalTime iso={p.last_request_at} />
                        </p>
                    </Inset>
                )
            })}
            {errors.length > 0 && (
                <div className="flex flex-col gap-2">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-fi-muted">Recent errors</p>
                    <ul className="flex flex-col gap-2">
                        {errors.slice(0, 5).map((e, i) => (
                            <li key={i} className="flex items-center gap-2 text-[13px]">
                                <Pill tone="loss">{e.status_code ?? 'net'}</Pill>
                                <span className="min-w-0 flex-1 truncate font-mono text-fi-text" title={e.endpoint}>
                                    {e.endpoint}
                                </span>
                                <LocalTime iso={e.created_at} className="shrink-0 text-xs text-fi-muted" />
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    )
}

const ModelHealth = ({ data }) => {
    const { model, summary: s, coverage } = data
    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-fi-strong">{model.name}</span>
                <Pill tone={model.kind === 'baseline' ? 'momentum' : 'win'}>{model.version}</Pill>
            </div>
            <dl className="grid grid-cols-3 gap-4 text-sm">
                <div>
                    <dt className="text-xs text-fi-muted">Accuracy</dt>
                    <dd className="font-display text-xl font-bold tabular-nums text-fi-strong">{s.accuracy == null ? '—' : pct0(s.accuracy)}</dd>
                </div>
                <div>
                    <dt className="text-xs text-fi-muted">Brier</dt>
                    <dd className="font-display text-xl font-bold tabular-nums text-fi-strong">{s.brier ?? '—'}</dd>
                </div>
                <div>
                    <dt className="text-xs text-fi-muted">Coverage</dt>
                    <dd className="font-display text-xl font-bold tabular-nums text-fi-strong">
                        {coverage.evaluated}/{coverage.finished}
                    </dd>
                </div>
            </dl>
            <p className="text-xs text-fi-muted">
                Graded on {data.competition?.name ?? 'the latest World Cup'}; guessing scores Brier {s.uniform_brier}.{' '}
                <Link to="/predict" className="font-semibold text-fi-link">
                    Details →
                </Link>
            </p>
        </div>
    )
}

/** "Model data up to <date>": the last match in the dataset the model's features come from. */
const ModelFreshness = ({ query }) => {
    if (query.error) {
        return (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-fi-muted">
                <span>Couldn&apos;t load the model&apos;s data date.</span>
                <Button onClick={query.reload}>
                    <RefreshCw className="size-4" aria-hidden="true" /> Try again
                </Button>
            </div>
        )
    }
    if (!query.data) return <Skeleton className="h-16" />
    const { data_up_to: upTo, evaluation } = query.data
    return (
        <Inset className="flex flex-col gap-1 p-4">
            <p className="text-sm font-semibold text-fi-strong">
                {upTo ? `Model data up to ${calendarDate(upTo)}` : 'The baseline model has no match dataset'}
            </p>
            {evaluation?.dataset_matches != null && (
                <p className="text-xs text-fi-muted tabular-nums">{evaluation.dataset_matches.toLocaleString()} international matches</p>
            )}
        </Inset>
    )
}

const RecentPredictions = ({ rows }) =>
    rows.length === 0 ? (
        <EmptyState title="No predictions saved yet" />
    ) : (
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {rows.map((p) => (
                <li key={p.id}>
                    <Inset className="flex h-full flex-col gap-2 p-4">
                        <div className="flex flex-col gap-1">
                            <p className="flex flex-wrap items-center gap-x-2 font-semibold text-fi-strong">
                                <Nation name={p.home_team ?? 'Home'} size="sm" /> <span className="text-fi-muted">vs</span>{' '}
                                <Nation name={p.away_team ?? 'Away'} size="sm" />
                            </p>
                            <LocalTime iso={p.created_at} className="text-xs text-fi-muted" />
                        </div>
                        <ProbabilitySplit
                            home={p.win_prob_home}
                            draw={p.draw_prob}
                            away={p.win_prob_away}
                            homeLabel={p.home_team ?? 'Home'}
                            awayLabel={p.away_team ?? 'Away'}
                        />
                        <p className="mt-auto text-xs text-fi-muted">by {p.user_name || p.user_email || 'unknown user'}</p>
                    </Inset>
                </li>
            ))}
        </ul>
    )

const AdminDashboard = () => {
    usePageTitle('Admin')
    const overview = useApi('admin-overview', (signal) => fetchAdminOverview(signal))
    const users = useApi('admin-users', (signal) => fetchAdminUsers(signal))
    const apiUsage = useApi('admin-api-usage', (signal) => fetchApiUsage(signal))
    const modelCheck = useApi('model-check', (signal) => fetchModelCheck(signal))
    const modelSummary = useApi('model-summary', (signal) => fetchModelSummary(signal))
    const jobs = useApi('admin-jobs', (signal) => fetchAdminJobs(signal))
    const leagueStats = useApi('admin-league', (signal) => fetchAdminLeague(signal))
    const reported = useApi('admin-reported-comments', (signal) => fetchReportedComments(signal))
    const messages = useFreshApi('admin-reported-messages', (signal) => fetchReportedMessages(signal), 'messages', 'id')
    const mutes = useApi('admin-mutes', (signal) => fetchMutes(signal))
    const hiddenProfiles = useApi('admin-hidden-profiles', (signal) => fetchHiddenProfiles(signal))
    const community = useApi('admin-community', (signal) => fetchCommunity(signal))
    const requests = useFreshApi('admin-community-requests', (signal) => fetchCommunityRequests(signal), 'requests', 'key')
    const push = useApi('admin-push', (signal) => fetchPush(signal))
    const weeklyEmail = useApi('admin-weekly-email', (signal) => fetchWeeklyEmailPanel(signal))
    const news = useApi('admin-news', (signal) => fetchNewsPanel(signal))
    const moderationLog = useApi('admin-moderation-log', (signal) => fetchModerationLog(signal))
    const [roles, setRoles] = useState(() => new Map()) // changed in the users table, by loaded row; "Refresh" brings new rows
    const queries = [overview, users, apiUsage, modelCheck, modelSummary, jobs, leagueStats, reported, messages, mutes, hiddenProfiles, community, requests, push, weeklyEmail, news, moderationLog]

    const refresh = () => queries.forEach((q) => q.reload())
    const muteChanged = () => [reported, messages, mutes, moderationLog].forEach((q) => q.reload())
    const profileChanged = () => [reported, messages, hiddenProfiles, moderationLog].forEach((q) => q.reload())
    const communityChanged = () => [community, moderationLog].forEach((q) => q.reload())
    const jobsChanged = () => [jobs, moderationLog].forEach((q) => q.reload())
    const pushChanged = () => [push, moderationLog].forEach((q) => q.reload())
    const weeklyEmailChanged = () => [weeklyEmail, jobs, moderationLog].forEach((q) => q.reload())
    const newsChanged = () => [news, moderationLog].forEach((q) => q.reload())
    const requestDecided = () => {
        requests.reload()
        communityChanged() // it lists the new room
    }
    const roleChanged = (row, role) => {
        setRoles((map) => new Map(map).set(row, role))
        communityChanged() // it says how many moderators there are
    }
    const busy = queries.some((q) => q.loading)

    const o = overview.data
    const api = apiUsage.data?.providers ?? []
    const apiRequests = api.reduce((n, p) => n + p.requests_24h, 0)
    const apiErrors = api.reduce((n, p) => n + p.errors_24h, 0)
    const daily = o?.predictions.daily ?? []

    return (
        <div className="admin-focus flex flex-col gap-6">
            <header className="flex flex-wrap items-end justify-between gap-4">
                <div>
                    <h1 className="font-display text-4xl font-bold text-fi-strong sm:text-[44px]">Platform overview</h1>
                    <p className="mt-2 text-[15px] text-fi-muted">For admins: users, prediction activity, the league and background jobs.</p>
                </div>
                <Button onClick={refresh} disabled={busy}>
                    <RefreshCw className={`size-4 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" /> Refresh
                </Button>
            </header>

            {overview.error ? (
                <ErrorState title="Couldn't load the overview" error={overview.error} onRetry={overview.reload} />
            ) : !o ? (
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4" role="status">
                    <span className="sr-only">Loading the overview…</span>
                    {[0, 1, 2, 3].map((i) => (
                        <Skeleton key={i} className="h-28" />
                    ))}
                </div>
            ) : (
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                    <Kpi label="Users" value={num(o.users.total)} caption={`+${num(o.users.new_7d)} new this week · ${num(o.users.admins)} admin`} />
                    <Kpi label="Active users" value={num(o.users.active_7d)} caption="Signed in during the last 7 days" />
                    <Kpi label="Predictions" value={num(o.predictions.total)} caption={`${num(o.predictions.last_7d)} in the last 7 days`} />
                    <Kpi
                        label="API requests (24 h)"
                        value={apiUsage.data ? num(apiRequests) : '—'}
                        caption={apiUsage.data ? `${num(apiErrors)} error${apiErrors === 1 ? '' : 's'}` : 'Request log unavailable'}
                        tone={apiErrors ? 'text-fi-momentum' : 'text-fi-strong'}
                    />
                </div>
            )}

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
                <Panel
                    title="Predictions per day"
                    subtitle={
                        o
                            ? `Last 14 days · ${num(daily.reduce((n, d) => n + d.count, 0))} total · ${num(o.predictions.predictors_7d)} users predicting this week`
                            : 'Last 14 days'
                    }
                >
                    <PanelState query={overview} label="predictions per day" skeleton="h-48">
                        {() =>
                            daily.some((d) => d.count > 0) ? (
                                <DailyBars data={daily} fill />
                            ) : (
                                <EmptyState title="No predictions in the last 14 days">
                                    {num(o.predictions.total)} saved in total; the chart fills in as users save new predictions.
                                </EmptyState>
                            )
                        }
                    </PanelState>
                </Panel>
                <Panel icon={Activity} title="API monitoring" subtitle="External football data · last 24 hours">
                    <PanelState query={apiUsage} label="API usage">
                        {(data) => <ApiHealth data={data} />}
                    </PanelState>
                </Panel>
            </div>

            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
                <Panel icon={Trophy} title="Fan vs AI League" subtitle="This season · points per graded pick">
                    <PanelState query={leagueStats} label="league stats">
                        {(data) => <LeagueSummary data={data} />}
                    </PanelState>
                </Panel>
                <Panel icon={FlaskConical} title="Prediction model" subtitle="Live model, its data and graded accuracy">
                    <ModelFreshness query={modelSummary} />
                    <PanelState query={modelCheck} label="the model check" skeleton="h-24">
                        {(data) => <ModelHealth data={data} />}
                    </PanelState>
                </Panel>
                <Panel icon={Server} title="Background jobs" subtitle="Last run of each job" className="md:col-span-2 xl:col-span-1">
                    <PanelState query={jobs} label="job status">
                        {(data) => <JobsList jobs={data.jobs} liveAlerts={data.live_alerts} liveEvents={data.live_events} onChanged={jobsChanged} />}
                    </PanelState>
                </Panel>
            </div>

            <ReportedComments query={reported} onHandled={moderationLog.reload} onMuteChanged={muteChanged} onProfileChanged={profileChanged} />

            <ReportedMessages query={messages} onHandled={moderationLog.reload} onMuteChanged={muteChanged} onProfileChanged={profileChanged} />

            <MutedUsers query={mutes} onChanged={muteChanged} community />

            <HiddenProfiles query={hiddenProfiles} onChanged={profileChanged} />

            <CommunityPanel query={community} onChanged={communityChanged} />

            <RequestedCommunities query={requests} onChanged={requestDecided} />

            <PushPanel query={push} onChanged={pushChanged} />

            <WeeklyEmailPanel query={weeklyEmail} onChanged={weeklyEmailChanged} />

            <NewsPanel query={news} onChanged={newsChanged} />

            <SendNotice query={users} roles={roles} onSent={moderationLog.reload} />

            <ModerationLog query={moderationLog} />

            <Panel title="Users" subtitle={users.data ? `${num(users.data.total)} registered` : 'Registered accounts'}>
                <PanelState query={users} label="users" skeleton="h-56">
                    {(data) => <UsersTable users={data.users} onRoleChanged={roleChanged} />}
                </PanelState>
            </Panel>

            <Panel title="Latest predictions" subtitle="Across all users">
                <PanelState query={overview} label="the latest predictions" skeleton="h-40">
                    {(data) => <RecentPredictions rows={data.recent_predictions.slice(0, 6)} />}
                </PanelState>
            </Panel>
        </div>
    )
}

export default AdminDashboard
