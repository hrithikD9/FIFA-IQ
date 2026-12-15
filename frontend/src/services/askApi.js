import { authenticatedFetch } from './api'

// "Ask the match": answers built only from a finished match's data (see backend/app/services/ask.py).

/** Suggested questions: { en: [...], bn: [...] }. */
export const fetchAskSuggestions = (signal) => authenticatedFetch('/ask/suggestions', { signal })

/** { answer, answerable, evidence: [{ id, label }], cached } */
export const askMatch = (matchId, { question, lang }, signal) =>
    authenticatedFetch(`/ask/matches/${matchId}`, { method: 'POST', body: JSON.stringify({ question, lang }), signal })

// "Ask about the club": answers about a club's history from its Wikipedia article (backend/app/services/club_ask.py).

/** { supported, reason?, article: { title, url }, suggestions: { en, bn } } */
export const fetchClubAskInfo = (teamId, signal) => authenticatedFetch(`/ask/club/${teamId}`, { signal })

/** { answer, answerable, evidence: [{ id, label }], link: { title, url }, as_of, cached } */
export const askClub = (teamId, { question, lang }, signal) =>
    authenticatedFetch(`/ask/club/${teamId}`, { method: 'POST', body: JSON.stringify({ question, lang }), signal })
