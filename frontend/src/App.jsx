import React from 'react'
import './index.css'
import { Navigate, Routes, Route } from 'react-router-dom'
import Home from './pages/Home'
import Login from './pages/Login'
import Signup from './pages/Signup'
import ForgotPassword from './pages/ForgotPassword'
import ResetPassword from './pages/ResetPassword'
import UserDashboard from './pages/UserDashboard'
import AdminDashboard from './pages/AdminDashboard'
import Moderation from './pages/Moderation'
import Community from './pages/Community'
import LegacyTimelinePage from './pages/LegacyTimelinePage'
import Legends from './pages/Legends'
import LegendDetails from './pages/LegendDetails'
import PersonalSettings from './pages/PersonalSettings'
import AdminGuard from './components/AdminGuard'
import UserGuard from './components/UserGuard'
import ModeratorGuard from './components/ModeratorGuard'
import CommunityGuard from './components/CommunityGuard'
import ProtectedRoute from './components/ProtectedRoute'
import GuestRoute from './components/GuestRoute'
import AppShell from './components/shell/AppShell'
import SiteLayout from './components/shell/SiteLayout'
import Fixtures from './pages/Fixtures'
import Welcome from './pages/Welcome'
import Results from './pages/Results'
import Scorecard from './pages/Scorecard'
import TeamDetails, { TeamsIndex } from './pages/TeamDetails'
import Players from './pages/Players'
import PlayerDetails from './pages/PlayerDetails'
import LiveScores from './pages/LiveScores'
import MatchPrediction from './pages/MatchPrediction'
import League from './pages/League'
import Notifications from './pages/Notifications'
import News from './pages/News'
import NotFound from './pages/NotFound'
import Privacy from './pages/Privacy'
import Terms from './pages/Terms'
import WeeklyEmail from './pages/WeeklyEmail'

function App() {

  return (
    <Routes>
      {/* Public routes */}
      {/* Open to everyone: sidebar shell when signed in, public navbar otherwise. */}
      <Route element={<SiteLayout />}>
        <Route path='/' element={<Home/>}/>
        <Route path='/news' element={<News />}/>
        <Route path='/history' element={<LegacyTimelinePage />}/>
        <Route path='/legends' element={<Legends />}/>
        <Route path='/legends/:legendId' element={<LegendDetails />}/>
        <Route path='/privacy' element={<Privacy />}/>
        <Route path='/terms' element={<Terms />}/>
        <Route path='/weekly-email' element={<WeeklyEmail />}/>
        <Route path='*' element={<NotFound />}/>
      </Route>
      <Route path='/login' element={<GuestRoute><Login/></GuestRoute>}/>
      <Route path='/forgot-password' element={<ForgotPassword/>}/>
      <Route path='/reset-password' element={<ResetPassword/>}/>
      <Route path='/signup' element={<GuestRoute><Signup/></GuestRoute>}/>
      <Route
        path='/signup/step-2'
        element={<Navigate to='/signup' replace />}
      />

      {/* Protected routes */}
      <Route element={<ProtectedRoute />}>

        {/* Profile completion (Google sign-ups, older accounts). */}
        <Route path='/welcome' element={<Welcome />}/>

        {/* Football data pages share the redesigned shell (sidebar + top bar). */}
        <Route element={<AppShell />}>
          {/* User workspace: non-admins only (admins are sent to /admin). */}
          <Route path='/dashboard' element={<UserGuard><UserDashboard /></UserGuard>}/>
          {/* Admin workspace: admins only (others are sent to /dashboard). */}
          <Route path='/admin' element={<AdminGuard><AdminDashboard /></AdminGuard>}/>
          {/* Moderators and admins, as the server says (others are sent to /dashboard). */}
          <Route path='/moderation' element={<ModeratorGuard><Moderation /></ModeratorGuard>}/>
          {/* Only for people who can see Community, as the server says (for others the page doesn't exist). */}
          <Route path='/community/:roomId?' element={<CommunityGuard><Community /></CommunityGuard>}/>
          <Route path='/profile' element={<PersonalSettings />}/>
          <Route path='/notifications' element={<Notifications />}/>
          <Route path='/predict' element={<MatchPrediction />}/>
          <Route path='/predictions' element={<Navigate to='/predict' replace />}/>
          <Route path='/league' element={<League />}/>
          <Route path='/fixtures' element={<Fixtures />}/>
          <Route path='/live' element={<LiveScores />}/>
          <Route path='/results' element={<Results />}/>
          <Route path='/results/:matchId' element={<Scorecard />}/>
          <Route path='/teams' element={<TeamsIndex />}/>
          <Route path='/teams/:teamId' element={<TeamDetails />}/>
          <Route path='/players' element={<Players />}/>
          <Route path='/players/:playerId' element={<PlayerDetails />}/>
        </Route>
      </Route>
    </Routes>
  )
}

export default App
