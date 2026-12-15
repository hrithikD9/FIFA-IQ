import React, { useId, useState } from 'react'
import { AlertTriangle, Check, CheckCircle2, Eye, EyeOff, X } from 'lucide-react'
import { checkPassword } from '../../utils/password'

const inputClass = (invalid) =>
    `min-h-12 w-full rounded-xl border bg-fi-inset px-4 text-[15px] text-fi-strong placeholder:text-fi-muted/70 transition-colors focus:outline-none ${
        invalid ? 'border-fi-loss/70 focus:border-fi-loss' : 'border-fi-border focus:border-fi-accent'
    }`

/** Labelled text input. `hint` and `error` are announced via aria-describedby. */
export const TextField = ({ label, hint, error, labelRight, className = '', ...input }) => {
    const id = useId()
    const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined
    return (
        <div className={`flex flex-col gap-1.5 ${className}`}>
            <div className="flex items-center justify-between gap-3">
                <label htmlFor={id} className="text-sm font-medium text-fi-text">
                    {label}
                </label>
                {labelRight}
            </div>
            <input id={id} aria-invalid={Boolean(error)} aria-describedby={describedBy} className={inputClass(error)} {...input} />
            {hint && !error && (
                <p id={`${id}-hint`} className="text-xs text-fi-muted">
                    {hint}
                </p>
            )}
            {error && (
                <p id={`${id}-error`} className="text-xs text-fi-loss">
                    {error}
                </p>
            )}
        </div>
    )
}

/** Password input with a show/hide toggle. */
export const PasswordField = ({ label, error, labelRight, ...input }) => {
    const id = useId()
    const [visible, setVisible] = useState(false)
    return (
        <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-3">
                <label htmlFor={id} className="text-sm font-medium text-fi-text">
                    {label}
                </label>
                {labelRight}
            </div>
            <div className="relative">
                <input
                    id={id}
                    type={visible ? 'text' : 'password'}
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? `${id}-error` : undefined}
                    className={`${inputClass(error)} pr-12`}
                    {...input}
                />
                <button
                    type="button"
                    onClick={() => setVisible((v) => !v)}
                    aria-label={visible ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 grid w-12 place-items-center text-fi-muted hover:text-fi-strong"
                >
                    {visible ? <EyeOff className="size-4.5" aria-hidden="true" /> : <Eye className="size-4.5" aria-hidden="true" />}
                </button>
            </div>
            {error && (
                <p id={`${id}-error`} className="text-xs text-fi-loss">
                    {error}
                </p>
            )}
        </div>
    )
}

/** Live checklist of the shared password rules. */
export const PasswordRules = ({ password }) => (
    <ul className="grid grid-cols-2 gap-1.5 text-xs" aria-label="Password requirements">
        {checkPassword(password).map((r) => (
            <li key={r.id} className={`flex items-center gap-1.5 ${r.ok ? 'text-fi-win' : 'text-fi-muted'}`}>
                {r.ok ? <Check className="size-3.5" aria-hidden="true" /> : <X className="size-3.5" aria-hidden="true" />}
                {r.label}
            </li>
        ))}
    </ul>
)

export const Alert = ({ tone = 'error', children }) => {
    const styles = {
        error: 'border-fi-loss/40 bg-fi-loss/10 text-fi-loss',
        success: 'border-fi-win/40 bg-fi-win/10 text-fi-win',
        info: 'border-fi-accent/40 bg-fi-accent/10 text-fi-accent-light',
    }
    const Icon = tone === 'success' ? CheckCircle2 : AlertTriangle
    return (
        <div role={tone === 'error' ? 'alert' : 'status'} className={`flex gap-3 rounded-xl border px-4 py-3 text-sm ${styles[tone]}`}>
            <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div>{children}</div>
        </div>
    )
}

/** Primary full-width submit button with a busy state. */
export const SubmitButton = ({ busy, busyLabel, children, ...rest }) => (
    <button
        type="submit"
        disabled={busy || rest.disabled}
        className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-linear-to-r from-fi-accent to-fi-opp font-display text-base font-bold text-fi-on-accent shadow-[0_12px_40px_-14px_rgba(169,180,255,0.7)] transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:brightness-100"
        {...rest}
    >
        {busy ? busyLabel : children}
    </button>
)

export const GoogleIcon = () => (
    <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
        <path fill="#EA4335" d="M12 10.2v3.9h5.4c-.24 1.4-1.66 4.1-5.4 4.1-3.25 0-5.9-2.7-5.9-6s2.65-6 5.9-6c1.85 0 3.1.79 3.8 1.47l2.6-2.5C16.74 3.6 14.6 2.6 12 2.6 6.82 2.6 2.6 6.82 2.6 12s4.22 9.4 9.4 9.4c5.43 0 9.02-3.82 9.02-9.18 0-.62-.07-1.09-.15-1.56H12Z" />
    </svg>
)
