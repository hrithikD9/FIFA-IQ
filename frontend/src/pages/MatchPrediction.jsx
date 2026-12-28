import React, { Suspense, lazy, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { FlaskConical, Info } from 'lucide-react'
import MatchupBuilder from '../components/prediction/MatchupBuilder'
import PredictionResult, { PredictionSkeleton } from '../components/prediction/PredictionResult'
import WhatIfPanel from '../components/prediction/WhatIfPanel'
import PageTour from '../components/tour/PageTour'
import { Card, ErrorState, Pill, Skeleton } from '../components/football/ui'
import { useAuth } from '../context/useAuth'
import { useApi } from '../hooks/useApi'
import { useInView } from '../hooks/useInView'
import { computePrediction, fetchModel, savePrediction } from '../services/predictionApi'
import { formatLongDate } from '../utils/football'
import { usePageTitle } from '../hooks/usePageTitle'

// football-data.org spellings -> model (results dataset) spellings.
const NAME_ALIASES = {
    'bosnia-herzegovina': 'bosnia and herzegovina',
    'cape verde islands': 'cape verde',
    'congo dr': 'dr congo',
    czechia: 'czech republic',
}

// Below the fold: its code and data load only when scrolled near.
const ModelCheck = lazy(() => import('../components/prediction/ModelCheck'))

const LazyModelCheck = () => {
    const [ref, inView] = useInView('300px')
    return (
        <div ref={ref}>
            {inView ? (
                <Suspense fallback={<Skeleton className="h-72" />}>
                    <ModelCheck />
                </Suspense>
            ) : (
                <div data-lazy>
                    <Skeleton className="h-72" />
                </div>
            )}
        </div>
    )
}

export const ModelBadge = ({ model, dataUpTo }) =>
    model ? (
        <Card className="flex max-w-sm flex-col gap-1.5 p-4" data-tour="predict-model">
            <div className="flex items-center gap-2">
                <FlaskConical className="size-4 text-fi-accent" aria-hidden="true" />
                <p className="text-sm font-semibold text-fi-strong">{model.name}</p>
                <Pill tone={model.kind === 'baseline' ? 'momentum' : 'win'}>{model.version}</Pill>
            </div>
            <p className="text-xs leading-relaxed text-fi-muted">{model.description}</p>
            {dataUpTo ? (
                // Noon UTC keeps the calendar date the same in every time zone.
                <p className="text-xs text-fi-muted">Model data up to {formatLongDate(`${dataUpTo}T12:00:00Z`)}</p>
            ) : null}
        </Card>
    ) : null

const MatchPrediction = () => {
    usePageTitle('Match Prediction')
    const location = useLocation()
    const { user } = useAuth()
    // Prefill from "Predict" links: { home, away, externalMatchId, neutral, competition, utcDate }.
    const incoming = location.state ?? {}
    const modelQuery = useApi('prediction-model', (signal) => fetchModel(signal))
    const teams = modelQuery.data?.teams ?? []
    const known = (name) => {
        const key = (name ?? '').toLowerCase()
        const target = NAME_ALIASES[key] ?? key
        return teams.find((t) => t.toLowerCase() === target)
    }

    // Without a fixture link, start from the user's own national team.
    const [home, setHome] = useState(incoming.home ?? user?.favoriteNation?.name ?? '')
    const [away, setAway] = useState(incoming.away ?? '')
    const [neutral, setNeutral] = useState(Boolean(incoming.neutral))
    const [matchType, setMatchType] = useState(incoming.matchType ?? 'friendly')
    const [fixtureId, setFixtureId] = useState(incoming.externalMatchId ?? null)
    const [result, setResult] = useState(null)
    const [computing, setComputing] = useState(false)
    const [error, setError] = useState('')
    const [saveState, setSaveState] = useState({ saving: false, saved: false, error: '' })
    const [openedAt] = useState(() => Date.now())

    // Resolve prefilled names to the catalog spelling once teams load.
    const homeValue = known(home) ?? (teams.length ? '' : home)
    const awayValue = known(away) ?? (teams.length ? '' : away)
    const unsupported = teams.length ? [incoming.home, incoming.away].filter((n) => n && !known(n)) : []
    const fixture =
        fixtureId && incoming.externalMatchId === fixtureId
            ? {
                  competition: incoming.competition ?? 'Fixture',
                  date: incoming.utcDate ? formatLongDate(incoming.utcDate) : '',
                  played: incoming.utcDate ? new Date(incoming.utcDate).getTime() < openedAt : false,
              }
            : null
    // A linked, already-played fixture is predicted from pre-match data only.
    const kickoffUtc = fixture ? incoming.utcDate ?? null : null
    // Flag + code per team: the backend's national-team directory, else the fixture link's crest.
    const teamInfo = modelQuery.data?.team_info ?? {}
    const badgeFor = (name) => {
        if (!name) return null
        const info = teamInfo[name] ?? {}
        const fromFixture =
            name === known(incoming.home) ? incoming.homeCrest : name === known(incoming.away) ? incoming.awayCrest : null
        return { id: info.id ?? null, crest: info.crest ?? fromFixture ?? null, tla: info.tla ?? null }
    }

    const clearResult = () => {
        setResult(null)
        setError('')
        setSaveState({ saving: false, saved: false, error: '' })
    }
    const change = (setter) => (value) => {
        setter(value)
        setFixtureId(null) // a manual change detaches the prediction from the fixture
        clearResult()
    }

    const run = async () => {
        if (!homeValue || !awayValue) return
        setComputing(true)
        clearResult()
        try {
            setResult(
                await computePrediction({ homeTeam: homeValue, awayTeam: awayValue, neutral, matchType, kickoffUtc }),
            )
        } catch (e) {
            setError(e.message || 'Could not compute a prediction right now.')
        } finally {
            setComputing(false)
        }
    }

    const save = async () => {
        setSaveState({ saving: true, saved: false, error: '' })
        try {
            await savePrediction({
                homeTeam: result.home_team,
                awayTeam: result.away_team,
                neutral,
                matchType,
                externalMatchId: fixtureId,
                kickoffUtc,
            })
            setSaveState({ saving: false, saved: true, error: '' })
        } catch (e) {
            setSaveState({ saving: false, saved: false, error: e.message || 'Could not save the prediction.' })
        }
    }

    return (
        <div className="flex flex-col gap-6">
            <PageTour id="predict" ready={Boolean(modelQuery.data)} />
            <header className="flex flex-wrap items-end justify-between gap-5">
                <div className="max-w-2xl">
                    <h1 className="font-display text-4xl font-bold text-fi-strong sm:text-[44px]">Match Prediction</h1>
                    <p className="mt-2 text-[15px] leading-relaxed text-fi-muted">
                        Home win, draw and away win probabilities for national-team matches. Club matches aren&apos;t
                        predicted.
                    </p>
                </div>
                <ModelBadge model={modelQuery.data?.model} dataUpTo={modelQuery.data?.data_up_to} />
            </header>

            {modelQuery.error ? (
                <ErrorState error={modelQuery.error} onRetry={modelQuery.reload} />
            ) : (
                <MatchupBuilder
                    teams={teams}
                    badges={badgeFor}
                    home={homeValue}
                    away={awayValue}
                    onHomeChange={change(setHome)}
                    onAwayChange={change(setAway)}
                    onSwap={() => {
                        setHome(awayValue)
                        setAway(homeValue)
                        setFixtureId(null)
                        clearResult()
                    }}
                    neutral={neutral}
                    onNeutralChange={(value) => {
                        setNeutral(value)
                        clearResult()
                    }}
                    matchType={matchType}
                    onMatchTypeChange={(value) => {
                        setMatchType(value)
                        clearResult()
                    }}
                    onPredict={run}
                    computing={computing}
                    canPredict={Boolean(homeValue && awayValue) && !modelQuery.loading}
                    error={error}
                    notice={
                        unsupported.length > 0 && (
                            <div className="flex gap-3 rounded-xl border border-fi-momentum/40 bg-fi-momentum/10 px-4 py-3 text-sm text-fi-momentum">
                                <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                                <p>
                                    The current model can&apos;t predict {unsupported.join(' or ')} yet; it covers {teams.length}{' '}
                                    national teams. Pick a supported team below.
                                </p>
                            </div>
                        )
                    }
                />
            )}

            {computing ? (
                <PredictionSkeleton />
            ) : (
                result && (
                    <PredictionResult
                        key={`${result.home_team}-${result.away_team}-${result.neutral}-${result.match_type}`}
                        result={result}
                        fixture={fixture}
                        badges={{ home: badgeFor(result.home_team), away: badgeFor(result.away_team) }}
                        onSave={save}
                        saveState={saveState}
                    />
                )
            )}

            {!computing && result?.model?.kind === 'deep-learning' && (
                <WhatIfPanel
                    key={`what-if-${result.home_team}-${result.away_team}-${result.neutral}-${result.match_type}-${result.as_of}`}
                    base={{
                        homeTeam: result.home_team,
                        awayTeam: result.away_team,
                        neutral: result.neutral,
                        matchType: result.match_type,
                        kickoffUtc,
                        asOf: result.as_of,
                    }}
                    dataFrom={modelQuery.data?.data_from}
                    dataUpTo={modelQuery.data?.data_up_to}
                />
            )}

            <LazyModelCheck />
        </div>
    )
}

export default MatchPrediction
