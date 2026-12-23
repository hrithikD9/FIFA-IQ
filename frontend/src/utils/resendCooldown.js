// When a confirmation email was last sent to each address, for the resend button's wait.
// Kept outside the component, so the wait survives the button being removed and shown again.

export const RESEND_COOLDOWN_MS = 60_000

const lastSent = new Map() // address -> time (ms)

export const markResent = (address) => lastSent.set(address, Date.now())

/** Milliseconds left before another email may go to `address`; 0 when it may. */
export const resendWait = (address, now) => {
    const at = lastSent.get(address)
    return at === undefined ? 0 : Math.min(RESEND_COOLDOWN_MS, Math.max(0, at + RESEND_COOLDOWN_MS - now))
}

/** For tests. */
export const resetResendCooldown = () => lastSent.clear()
