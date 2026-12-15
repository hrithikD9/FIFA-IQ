import { authenticatedFetch } from './api'

// "Ask the match": answers built only from a finished match's data (see backend/app/services/ask.py).

/** Suggested questions: { en: [...], bn: [...] }. */
export const fetchAskSuggestions = (signal) => authenticatedFetch('/ask/suggestions', { signal })

/** { answer, answerable, evidence: [{ id, label }], cached } */
export const askMatch = (matchId, { question, lang }, signal) =>
    authenticatedFetch(`/ask/matches/${matchId}`, { method: 'POST', body: JSON.stringify({ question, lang }), signal })
