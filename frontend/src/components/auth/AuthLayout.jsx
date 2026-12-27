import React from 'react'
import { Link } from 'react-router-dom'
import pitchLaptop from '../../assets/pitch-laptop.svg'
import pitchPhone from '../../assets/pitch-phone.svg'

/**
 * Split layout shared by sign-in, sign-up, password and welcome pages: a football pitch beside
 * the page on laptops, and as a band above it on smaller screens. `wide` is for the steps
 * where people choose teams; the band is lower there.
 */
const AuthLayout = ({ title, subtitle, children, footer, wide = false }) => (
    <div className="flex min-h-dvh flex-col bg-fi-bg font-body text-fi-text lg:grid lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <header
            className={`relative shrink-0 overflow-hidden px-4 pt-[calc(1.25rem+env(safe-area-inset-top))] sm:px-8 lg:sticky lg:top-0 lg:h-dvh lg:p-10 ${
                wide ? 'h-[calc(72px+env(safe-area-inset-top))]' : 'h-[calc(168px+env(safe-area-inset-top))]'
            }`}
        >
            <picture>
                <source media="(min-width: 1024px)" srcSet={pitchLaptop} />
                <img src={pitchPhone} alt="" className="absolute inset-0 size-full object-cover object-[50%_30%] lg:object-center" />
            </picture>
            <Link to="/" className="relative font-display text-2xl font-bold text-white">
                FIFA-IQ
            </Link>
        </header>
        <main className="flex min-w-0 flex-1 justify-center px-4 pt-8 pb-[calc(2rem+env(safe-area-inset-bottom))] sm:px-8 lg:items-center">
            <div className={`flex w-full min-w-0 flex-col gap-7 ${wide ? 'max-w-3xl' : 'max-w-md'}`}>
                {(title || subtitle) && (
                    <header className="flex flex-col gap-2">
                        {title && <h1 className="font-display text-3xl font-bold text-fi-strong sm:text-4xl">{title}</h1>}
                        {subtitle && <p className="text-[15px] text-fi-muted">{subtitle}</p>}
                    </header>
                )}
                {children}
                {footer && <div className="text-sm text-fi-muted">{footer}</div>}
            </div>
        </main>
    </div>
)

export default AuthLayout
