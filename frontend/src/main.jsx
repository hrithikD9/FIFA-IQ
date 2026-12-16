import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App.jsx'
import { AuthProvider } from './context/AuthContext.jsx'
import { ToastProvider } from './components/ToastContext.jsx'
import { ThemeProvider } from './context/ThemeContext.jsx'
import { installTruncateTitles } from './utils/truncateTitles.js'
import { listenForInstall } from './utils/installPrompt.js'
import OfflineBanner from './components/pwa/OfflineBanner.jsx'
import PwaUpdates from './components/pwa/PwaUpdates.jsx'
import AppErrorBoundary from './components/AppErrorBoundary.jsx'
import { listenForPreloadErrors } from './utils/recovery.js'

listenForPreloadErrors()
installTruncateTitles()
listenForInstall()

createRoot(document.getElementById('root')).render(
  <AppErrorBoundary>
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <ToastProvider>
            <App />
            <PwaUpdates />
          </ToastProvider>
          <OfflineBanner />
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  </AppErrorBoundary>
)
