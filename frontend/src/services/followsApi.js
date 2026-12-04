import { authenticatedFetch } from './api'

// Clubs, national teams and players the signed-in user follows.

export const fetchFollows = (signal) => authenticatedFetch('/follows/', { signal })

export const followEntity = (entity) =>
    authenticatedFetch('/follows/', { method: 'POST', body: JSON.stringify(entity) })

export const unfollowEntity = (entityType, entityId) =>
    authenticatedFetch(`/follows/${entityType}/${entityId}`, { method: 'DELETE' })
