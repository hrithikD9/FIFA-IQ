import React from 'react'
import { Outlet } from 'react-router-dom'
import Footer from '../Footer'
import Navbar from '../Navbar'
import { useAuth } from '../../context/useAuth'
import AppShell from './AppShell'

/** Top navbar and footer for visitors who are not signed in. */
export const PublicLayout = () => (
    <div className="min-h-dvh bg-fi-bg font-body text-fi-text">
        <Navbar />
        <main className="mx-auto max-w-[1400px] px-4 py-10 sm:px-6 sm:py-12 lg:px-10">
            <Outlet />
        </main>
        <Footer />
    </div>
)

/**
 * Layout for pages anyone can open (homepage, football history, legends): signed-in
 * users get the same sidebar shell as the rest of the app, visitors get the
 * public navbar.
 */
const SiteLayout = () => {
    const { isAuthenticated, loading } = useAuth()
    // Avoid flashing the public navbar while the saved session is read.
    if (loading) return <div className="min-h-dvh bg-fi-bg" />
    return isAuthenticated ? <AppShell /> : <PublicLayout />
}

export default SiteLayout
