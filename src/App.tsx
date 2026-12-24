import { Navigate, Route, Routes } from 'react-router-dom'
import { CoupleProvider, useAuth } from './auth'
import { Layout } from './components/Layout'
import { Notice } from './components/Notice'
import { forgetPhotoLinks } from './lib/photos'
import { LiveProvider } from './live'
import { ConnectFour } from './pages/ConnectFour'
import { Dates } from './pages/Dates'
import { ElevenOne } from './pages/ElevenOne'
import { Games } from './pages/Games'
import { GinRummy } from './pages/GinRummy'
import { Home } from './pages/Home'
import { Journal } from './pages/Journal'
import { Login } from './pages/Login'
import { Mastermind } from './pages/Mastermind'
import { MonopolyDeal } from './pages/MonopolyDeal'
import { Notes } from './pages/Notes'
import { Photos } from './pages/Photos'
import { Song } from './pages/Song'
import { isConfigured, supabase } from './supabase'

export function App() {
  const auth = useAuth()

  if (!isConfigured) {
    return (
      <Notice title="Not connected yet">
        Add the Supabase URL and publishable key, then build again. SETUP.md has the steps.
      </Notice>
    )
  }

  switch (auth.status) {
    case 'loading':
      return (
        <div className="loading" role="status">
          <div className="vinyl spinning" />
          <span className="sr-only">Loading</span>
        </div>
      )
    case 'signed-out':
      return <Login />
    case 'not-a-member':
      return (
        <Notice title="This one’s private" action={{ label: 'Sign out', onClick: () => signOut() }}>
          Your account works, but it isn’t one of the two this site was made for.
        </Notice>
      )
    case 'offline':
      return (
        <Notice title="Can’t connect" action={{ label: 'Try again', onClick: auth.retry }}>
          Check your internet connection. If that’s fine, the site’s database may be paused.
        </Notice>
      )
    case 'ready':
      return (
        <CoupleProvider value={auth.couple}>
          <LiveProvider>
            <Routes>
              <Route element={<Layout onSignOut={signOut} />}>
                <Route index element={<Home />} />
                <Route path="journal" element={<Journal />} />
                <Route path="dates" element={<Dates />} />
                <Route path="photos" element={<Photos />} />
                <Route path="notes" element={<Notes />} />
                <Route path="song" element={<Song />} />
                <Route path="games" element={<Games />} />
                <Route path="games/connect-four" element={<ConnectFour />} />
                <Route path="games/gin-rummy" element={<GinRummy />} />
                <Route path="games/monopoly-deal" element={<MonopolyDeal />} />
                <Route path="games/mastermind" element={<Mastermind />} />
                <Route path="games/11-01" element={<ElevenOne />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </LiveProvider>
        </CoupleProvider>
      )
  }
}

/** Signs out this device only, and works even with no connection. */
function signOut() {
  forgetPhotoLinks()
  void supabase.auth.signOut({ scope: 'local' })
}
