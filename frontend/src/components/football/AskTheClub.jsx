import React from 'react'
import { BookOpen, ExternalLink, Library } from 'lucide-react'
import AskChat, { AnswerBubble, EvidenceChips } from './AskChat'
import { Card, ErrorState, Skeleton } from './ui'
import { useApi } from '../../hooks/useApi'
import { askClub, fetchClubAskInfo } from '../../services/askApi'

const NOT_IN_ARTICLE = { en: 'Not in the Wikipedia article', bn: 'উইকিপিডিয়া নিবন্ধে নেই' }
const LICENCE = 'https://creativecommons.org/licenses/by-sa/4.0/'

/** "2026-12-10" -> "10 Dec 2026" (Bangla digits in Bangla), never shifted by the time zone. */
const revisionDate = (ymd, lang) =>
    new Date(`${ymd}T00:00:00Z`).toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
    })

const AsOf = ({ date, lang }) =>
    date && (
        <p className="text-xs text-fi-muted">
            {lang === 'bn' ? `উইকিপিডিয়া অনুযায়ী, ${revisionDate(date, lang)} পর্যন্ত` : `According to Wikipedia, as of ${revisionDate(date, lang)}`}
        </p>
    )

const ReadMore = ({ link }) =>
    link?.url && (
        <a
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
            lang="en"
            className="inline-flex min-h-9 items-center gap-1.5 self-start text-[13px] font-semibold text-fi-link hover:text-fi-accent-light"
        >
            <ExternalLink className="size-3.5" aria-hidden="true" /> Read more on Wikipedia
            <span className="sr-only"> ({link.title}, opens in a new tab)</span>
        </a>
    )

const Answer = ({ lang, res }) => (
    <AnswerBubble lang={lang} answerable={res.answerable} cached={res.cached} notInLabel={NOT_IN_ARTICLE[lang]}>
        {res.answerable && <AsOf date={res.as_of} lang={lang} />}
        <p className="text-sm leading-relaxed text-fi-text">{res.answer}</p>
        <EvidenceChips evidence={res.evidence ?? []} label="Sections used" />
        <ReadMore link={res.link} />
    </AnswerBubble>
)

const Footer = ({ article }) => (
    <span className="inline-flex flex-wrap items-center gap-1.5">
        <BookOpen className="size-3.5 text-fi-win" aria-hidden="true" />
        <span>
            Answers from{' '}
            <a href={article.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-fi-link hover:text-fi-accent-light">
                Wikipedia
            </a>{' '}
            (
            <a href={LICENCE} target="_blank" rel="noopener noreferrer" className="text-fi-link hover:text-fi-accent-light">
                CC BY-SA
            </a>
            ). Not verified by FIFA-IQ.
        </span>
    </span>
)

/**
 * Questions about a club's history (legends, top scorers, honours, memorable matches),
 * answered only from its English Wikipedia article. Clubs only for now.
 */
const AskTheClub = ({ teamId, clubName }) => {
    const info = useApi(`ask-club:${teamId}`, (signal) => fetchClubAskInfo(teamId, signal))
    const title = `Ask about ${clubName}`

    if (info.loading && !info.data) return <Skeleton className="h-48" />
    if (info.error) return <ErrorState title={`Couldn't load ${title}`} error={info.error} onRetry={info.reload} />
    if (info.data?.reason === 'national') return null // national teams aren't supported yet
    if (!info.data?.supported) {
        return (
            <Card role="region" aria-label={title} className="flex items-start gap-4 p-6">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-fi-inset text-fi-muted">
                    <Library className="size-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                    <h2 className="font-display text-xl font-semibold text-white">{title}</h2>
                    <p className="text-[13px] text-fi-muted">
                        This club isn&apos;t supported yet: we couldn&apos;t confirm its Wikipedia article.
                    </p>
                </div>
            </Card>
        )
    }

    const { article, suggestions } = info.data
    return (
        <AskChat
            title={title}
            subtitle="Club history from its Wikipedia article: legends, top scorers, honours and more."
            icon={<Library className="size-5" aria-hidden="true" />}
            suggestions={suggestions}
            ask={(question, lang) => askClub(teamId, { question, lang })}
            renderAnswer={(m) => <Answer lang={m.lang} res={m.res} />}
            inputLabel={`Your question about ${clubName}`}
            placeholder={{ en: `Ask about ${clubName}'s history`, bn: 'ক্লাবের ইতিহাস নিয়ে প্রশ্ন করুন' }}
            footer={<Footer article={article} />}
        />
    )
}

export default AskTheClub
