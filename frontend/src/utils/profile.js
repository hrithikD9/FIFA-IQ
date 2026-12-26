// Profile limits and checks: the same rules as the server (backend/app/services/profiles.py).

export const BIO_MAX = 160
export const NAME_LIMITS = [2, 60]
export const LEADERBOARD_NAME_LIMITS = [2, 30]
export const ANONYMOUS = 'Anonymous fan'

/** Said at sign-up, on Welcome and in the settings. What the card shows: components/fans/FanCard.jsx. */
export const PUBLIC_PROFILE =
    'Your profile is public: signed-in users can see your name, photo, when you joined, favourite club and national team, league results and comments.'

export const squash = (s) => s.split(/\s+/).filter(Boolean).join(' ')

/** Same rules as the server (backend/app/services/profiles.py). */
export const nameError = (value, [low, high], label, required = true) => {
    const text = squash(value ?? '')
    if (!text) return required ? 'Enter your name.' : ''
    return text.length < low || text.length > high ? `${label} must be ${low}–${high} characters.` : ''
}

export const bioError = (value) => ((value ?? '').trim().length > BIO_MAX ? `Bio must be at most ${BIO_MAX} characters.` : '')
