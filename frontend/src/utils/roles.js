/** The admin rule, as in backend/app/services/profiles.py. Only app_metadata counts: users can change user_metadata. */
export const isAdmin = (appMetadata) => Boolean(appMetadata?.is_admin || appMetadata?.role === 'admin')
