import React, { useEffect } from 'react'

const EMAIL = 'footballiq.neub@gmail.com'

export const MailLink = () => <a href={`mailto:${EMAIL}`}>{EMAIL}</a>

/** A page of plain text (Privacy policy, Terms): title, date, then h2, p and ul as they are. */
const LegalPage = ({ title, updated, children }) => {
    useEffect(() => {
        const before = document.title
        document.title = `${title} · FIFA-IQ`
        window.scrollTo(0, 0) // the links to it are at the end of long pages
        return () => {
            document.title = before
        }
    }, [title])

    return (
        <article className="mx-auto flex max-w-[680px] flex-col gap-4 pb-8 leading-relaxed wrap-break-word text-fi-text [&_a]:font-medium [&_a]:text-fi-link [&_a]:underline [&_a]:underline-offset-2 [&_h2]:mt-4 [&_h2]:font-display [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-fi-strong [&_strong]:font-semibold [&_strong]:text-fi-strong [&_ul]:flex [&_ul]:list-disc [&_ul]:flex-col [&_ul]:gap-2 [&_ul]:pl-5">
            <header className="flex flex-col gap-2">
                <h1 className="font-display text-3xl font-bold text-fi-strong sm:text-4xl">{title}</h1>
                <p className="text-sm text-fi-muted">Last updated {updated}</p>
            </header>
            {children}
        </article>
    )
}

export default LegalPage
