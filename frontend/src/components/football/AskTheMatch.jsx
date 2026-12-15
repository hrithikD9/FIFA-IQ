import React, { useEffect, useId, useRef, useState } from 'react'
import { AlertTriangle, Bookmark, MessagesSquare, RefreshCw, Send, ShieldCheck } from 'lucide-react'
import { Button, Card, Pill, Segmented } from './ui'
import { useApi } from '../../hooks/useApi'
import { askMatch, fetchAskSuggestions } from '../../services/askApi'

const MAX_QUESTION = 200

const LANGS = [
    { value: 'en', label: 'EN' },
    { value: 'bn', label: <span lang="bn">বাংলা</span> },
]

const NOT_IN_DATA = { en: "Not in this match's data", bn: 'এই ম্যাচের ডেটায় নেই' }

// Why a question failed, from the backend's `code`. Retrying can't help when the server's AI isn't set up or is refused.
const FAILURES = {
    not_configured: { title: 'AI not set up', retry: false },
    refused: { title: 'AI provider refused the request', retry: false },
    quota: { title: 'Free AI quota used up', retry: true },
    timeout: { title: 'The AI took too long', retry: true },
    bad_output: { title: 'No reliable answer', retry: true },
    unavailable: { title: 'AI unavailable', retry: true },
}

const failure = (e) => {
    if (e?.status === 429) return { title: 'Too many new questions', retry: false, text: e.message }
    if (e?.status == null) return { title: "Couldn't reach FIFA-IQ", retry: true, text: 'Check your connection and try again.' }
    const kind = FAILURES[e.body?.code] ?? { title: "Couldn't answer", retry: true }
    return { ...kind, text: e.message || 'Something went wrong. Please try again.' }
}

const Typing = () => (
    <div className="flex items-center gap-1 self-start rounded-2xl rounded-bl-md border border-fi-border bg-fi-inset px-4 py-3" role="status">
        <span className="sr-only">Writing an answer…</span>
        {[0, 1, 2].map((i) => (
            <span
                key={i}
                className="size-1.5 animate-bounce rounded-full bg-fi-muted motion-reduce:animate-none"
                style={{ animationDelay: `${i * 150}ms` }}
                aria-hidden="true"
            />
        ))}
    </div>
)

const Answer = ({ message }) => {
    const unanswerable = !message.answerable
    return (
        <div
            lang={message.lang}
            className={`flex max-w-[90%] flex-col gap-2 self-start rounded-2xl rounded-bl-md border px-4 py-3 ${
                unanswerable ? 'border-fi-draw/50 bg-fi-draw/10' : 'border-fi-border bg-fi-inset'
            }`}
        >
            {(unanswerable || message.cached) && (
                <div className="flex flex-wrap gap-2">
                    {unanswerable && (
                        <Pill tone="draw">
                            <AlertTriangle className="size-3.5" aria-hidden="true" /> {NOT_IN_DATA[message.lang]}
                        </Pill>
                    )}
                    {message.cached && (
                        <Pill tone="neutral">
                            <Bookmark className="size-3.5" aria-hidden="true" /> Saved answer
                        </Pill>
                    )}
                </div>
            )}
            <p className="text-sm leading-relaxed text-fi-text">{message.text}</p>
            {message.evidence.length > 0 && (
                <div className="flex flex-col gap-1">
                    <p className="text-xs text-fi-muted">Based on</p>
                    <ul className="flex flex-wrap gap-1.5" aria-label="Facts used">
                        {message.evidence.map((e) => (
                            <li key={e.id} lang="en" className="rounded-full bg-fi-accent/15 px-2.5 py-1 text-xs font-semibold text-fi-accent-light">
                                {e.label}
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    )
}

/**
 * Questions about a finished match, answered only from the data we have for it
 * (no possession, shots or xG). Each question is answered on its own.
 */
const AskTheMatch = ({ matchId }) => {
    const inputId = useId()
    const [lang, setLang] = useState('en')
    const [input, setInput] = useState('')
    const [messages, setMessages] = useState([])
    const [pending, setPending] = useState(false)
    const logRef = useRef(null)
    const nextId = useRef(0)
    const suggestions = useApi('ask-suggestions', (signal) => fetchAskSuggestions(signal))

    useEffect(() => {
        const log = logRef.current
        if (log) log.scrollTop = log.scrollHeight
    }, [messages, pending])

    const add = (message) => setMessages((all) => [...all, { id: nextId.current++, ...message }])

    // Only one failure is shown at a time: a retry takes the old one away, and a new failure replaces it.
    const dropFailures = () => setMessages((all) => all.filter((m) => m.role !== 'error'))

    const send = async (question, language = lang, { retry = false } = {}) => {
        const text = question.trim()
        if (!text || pending) return
        if (retry) dropFailures()
        else {
            add({ role: 'user', text, lang: language })
            setInput('')
        }
        setPending(true)
        try {
            const res = await askMatch(matchId, { question: text, lang: language })
            add({ role: 'assistant', text: res.answer, lang: language, answerable: res.answerable, evidence: res.evidence ?? [], cached: res.cached })
        } catch (e) {
            dropFailures()
            add({ role: 'error', ...failure(e), question: text, lang: language })
        } finally {
            setPending(false)
        }
    }

    const shown = suggestions.data?.[lang] ?? []
    return (
        <Card role="region" aria-label="Ask the match" className="flex flex-col gap-4 p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex min-w-0 items-center gap-4">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-fi-accent/10 text-fi-accent">
                        <MessagesSquare className="size-5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                        <h2 className="font-display text-xl font-semibold text-white">Ask the match</h2>
                        <p className="text-[13px] text-fi-muted">Short answers from this match&apos;s data.</p>
                    </div>
                </div>
                <Segmented options={LANGS} value={lang} onChange={setLang} label="Answer language" />
            </div>

            {shown.length > 0 && (
                <div className="flex flex-wrap gap-2" lang={lang}>
                    {shown.map((q) => (
                        <button
                            key={q}
                            type="button"
                            onClick={() => send(q)}
                            disabled={pending}
                            className="min-h-9 rounded-full border border-fi-border bg-fi-inset px-3 text-left text-[13px] text-fi-text transition-colors hover:border-fi-accent/50 disabled:opacity-50"
                        >
                            {q}
                        </button>
                    ))}
                </div>
            )}

            {(messages.length > 0 || pending) && (
                <div ref={logRef} role="log" aria-live="polite" aria-label="Answers" className="flex max-h-[28rem] flex-col gap-3 overflow-y-auto pr-1">
                    {messages.map((m) =>
                        m.role === 'user' ? (
                            <p
                                key={m.id}
                                lang={m.lang}
                                className="max-w-[85%] self-end rounded-2xl rounded-br-md bg-fi-accent px-4 py-2 text-sm text-[#11152A]"
                            >
                                {m.text}
                            </p>
                        ) : m.role === 'error' ? (
                            <div key={m.id} className="flex max-w-[90%] flex-col items-start gap-2 self-start rounded-2xl border border-fi-loss/40 px-4 py-3">
                                <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-fi-loss">
                                    <AlertTriangle className="size-4" aria-hidden="true" /> {m.title}
                                </p>
                                <p className="text-sm text-fi-text">{m.text}</p>
                                {m.retry && (
                                    <Button onClick={() => send(m.question, m.lang, { retry: true })} disabled={pending} className="min-h-9 px-3">
                                        <RefreshCw className="size-4" aria-hidden="true" /> Try again
                                    </Button>
                                )}
                            </div>
                        ) : (
                            <Answer key={m.id} message={m} />
                        ),
                    )}
                    {pending && <Typing />}
                </div>
            )}

            <form
                className="flex flex-col gap-2"
                onSubmit={(e) => {
                    e.preventDefault()
                    send(input)
                }}
            >
                <label htmlFor={inputId} className="sr-only">
                    Your question about this match
                </label>
                <div className="flex gap-2">
                    <input
                        id={inputId}
                        lang={lang}
                        value={input}
                        maxLength={MAX_QUESTION}
                        onChange={(e) => setInput(e.target.value)}
                        placeholder={lang === 'bn' ? 'এই ম্যাচ নিয়ে প্রশ্ন করুন' : 'Ask about this match'}
                        className="min-h-11 min-w-0 flex-1 rounded-xl border border-fi-border bg-fi-inset px-4 text-sm text-white placeholder:text-fi-muted focus:border-fi-accent"
                    />
                    <Button type="submit" variant="primary" disabled={!input.trim() || pending} aria-label="Ask">
                        <Send className="size-4" aria-hidden="true" />
                        <span className="max-sm:sr-only">Ask</span>
                    </Button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fi-muted">
                    <span className="inline-flex items-center gap-1.5">
                        <ShieldCheck className="size-3.5 text-fi-win" aria-hidden="true" /> Only from this match&apos;s data
                    </span>
                    <span className="tabular-nums" aria-live="polite">
                        {input.length}/{MAX_QUESTION}
                    </span>
                </div>
            </form>
        </Card>
    )
}

export default AskTheMatch
