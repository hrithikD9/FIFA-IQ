/**
 * Installable app (vite-plugin-pwa). The service worker precaches only the app shell
 * (JS, CSS, HTML, icons) and caches Google Fonts. Every other request is left alone and goes
 * straight to the network: Supabase (auth), the FIFA-IQ API (/api/v1: user data, football data,
 * AI answers) and anything sent with an Authorization header. So nothing personal is cached
 * and scores are never served stale.
 *
 * Pages (navigations) always come from the network while online, so a new deploy's index.html
 * is used at once; the precached shell is only the offline fallback. A new service worker takes
 * over as soon as it is installed and deletes the previous build's caches, so an old
 * index.html can't keep pointing at assets that no longer exist.
 */
const DARK_BG = '#0B0D14' // fi-bg

export const pwaOptions = (env = process.env) => ({
    registerType: 'autoUpdate', // a new version takes over at once; open tabs are offered "Refresh"
    injectRegister: false, // registered from src/components/pwa/PwaUpdates.jsx
    // `npm run dev` registers no service worker unless VITE_PWA_DEV=true.
    devOptions: { enabled: env.VITE_PWA_DEV === 'true', type: 'module' },
    includeManifestIcons: false, // already precached by globPatterns below
    manifest: {
        id: '/',
        name: 'FIFA-IQ',
        short_name: 'FIFA-IQ',
        description: 'Live scores, fixtures, teams and players, plus a deep-learning model that forecasts international matches.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: DARK_BG,
        background_color: DARK_BG,
        icons: [
            { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
            { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
            { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
            { src: 'maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
    },
    workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico}'],
        globIgnores: ['**/EmojiBox-*.js', 'goal-push.png', 'red-push.png', 'share.png'], // loaded when someone opens it, when a goal or a red card is shown, and by the sites that show a link to ours
        importScripts: ['/push-sw.js'], // notifications while the site is closed
        cleanupOutdatedCaches: true,
        skipWaiting: true,
        clientsClaim: true,
        // No cache-first shell for pages (the plugin adds one unless this is null), and `/` is not
        // matched to the precached index.html: pages are handled by the first route below. (Only a
        // literal /index.html URL, which the app never links to, still comes from the precache.)
        navigateFallback: null,
        directoryIndex: '',
        runtimeCaching: [
            {
                // Network only; the precached shell only when the network fails (offline).
                // API paths are never answered with the page.
                urlPattern: ({ request, url, sameOrigin }) =>
                    request.mode === 'navigate' && sameOrigin && !url.pathname.startsWith('/api/'),
                handler: 'NetworkOnly',
                options: { precacheFallback: { fallbackURL: 'index.html' } },
            },
            {
                urlPattern: ({ url }) => url.origin === 'https://fonts.googleapis.com',
                handler: 'StaleWhileRevalidate',
                options: { cacheName: 'google-fonts-css' },
            },
            {
                urlPattern: ({ url }) => url.origin === 'https://fonts.gstatic.com',
                handler: 'CacheFirst',
                options: {
                    cacheName: 'google-fonts-files',
                    expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365 },
                    cacheableResponse: { statuses: [0, 200] },
                },
            },
        ],
    },
})
