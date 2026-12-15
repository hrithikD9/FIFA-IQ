import React from 'react'
import { MessagesSquare, ShieldCheck } from 'lucide-react'
import AskChat, { AnswerBubble, EvidenceChips } from './AskChat'
import { useApi } from '../../hooks/useApi'
import { askMatch, fetchAskSuggestions } from '../../services/askApi'

const NOT_IN_DATA = { en: "Not in this match's data", bn: 'এই ম্যাচের ডেটায় নেই' }

const Answer = ({ lang, res }) => (
    <AnswerBubble lang={lang} answerable={res.answerable} cached={res.cached} notInLabel={NOT_IN_DATA[lang]}>
        <p className="text-sm leading-relaxed text-fi-text">{res.answer}</p>
        <EvidenceChips evidence={res.evidence ?? []} label="Facts used" />
    </AnswerBubble>
)

/**
 * Questions about a finished match, answered only from the data we have for it
 * (no possession, shots or xG).
 */
const AskTheMatch = ({ matchId }) => {
    const suggestions = useApi('ask-suggestions', (signal) => fetchAskSuggestions(signal))
    return (
        <AskChat
            title="Ask the match"
            subtitle="Short answers from this match's data."
            icon={<MessagesSquare className="size-5" aria-hidden="true" />}
            suggestions={suggestions.data}
            ask={(question, lang) => askMatch(matchId, { question, lang })}
            renderAnswer={(m) => <Answer lang={m.lang} res={m.res} />}
            inputLabel="Your question about this match"
            placeholder={{ en: 'Ask about this match', bn: 'এই ম্যাচ নিয়ে প্রশ্ন করুন' }}
            footer={
                <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="size-3.5 text-fi-win" aria-hidden="true" /> Only from this match&apos;s data
                </span>
            }
        />
    )
}

export default AskTheMatch
