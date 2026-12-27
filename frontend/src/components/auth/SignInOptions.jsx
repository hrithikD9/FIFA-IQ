import React, { useId } from 'react'
import { Link } from 'react-router-dom'
import { Mail } from 'lucide-react'
import { GoogleIcon } from './Fields'

/** One way to sign in. `lastUsed` puts a small tag on its border. */
const OptionButton = ({ icon, lastUsed, children, ...button }) => {
    const id = useId()
    return (
        <div className="relative">
            <button
                type="button"
                aria-describedby={lastUsed ? id : undefined}
                className="inline-flex min-h-12 w-full items-center justify-center gap-3 rounded-xl border border-fi-border bg-fi-surface font-semibold text-fi-strong transition-colors hover:border-fi-accent/50 disabled:opacity-60"
                {...button}
            >
                {icon}
                {children}
            </button>
            {lastUsed && (
                <span
                    id={id}
                    className="pointer-events-none absolute -top-2.5 right-3 rounded-full border border-fi-border bg-fi-bg px-2 py-px text-[11px] font-medium text-fi-text"
                >
                    Last used
                </span>
            )}
        </div>
    )
}

export const GoogleButton = ({ busy, ...button }) => (
    <OptionButton icon={<GoogleIcon />} disabled={busy} {...button}>
        {busy ? 'Opening Google…' : 'Continue with Google'}
    </OptionButton>
)

export const EmailButton = (button) => (
    <OptionButton icon={<Mail className="size-5" aria-hidden="true" />} {...button}>
        Continue with email
    </OptionButton>
)

/** The line between the Google button and the open form. */
export const OptionDivider = () => <span className="h-px bg-fi-border" aria-hidden="true" />

const LEGAL_LINK = 'underline underline-offset-2 hover:text-fi-strong'

/** `newTab` where leaving the page would lose what was typed. */
export const AgreeLine = ({ newTab = false }) => {
    const link = { className: LEGAL_LINK, ...(newTab && { target: '_blank', rel: 'noopener' }) }
    const hint = newTab && <span className="sr-only"> (opens in a new tab)</span>
    return (
        <p className="mt-6 text-xs">
            By continuing you agree to the{' '}
            <Link to="/terms" {...link}>
                Terms{hint}
            </Link>{' '}
            and the{' '}
            <Link to="/privacy" {...link}>
                Privacy policy{hint}
            </Link>
            .
        </p>
    )
}
