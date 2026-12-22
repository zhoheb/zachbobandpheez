import { useEffect } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { SITE_NAME } from '../config'
import { useOpenGames, useSummarize } from '../lib/games'
import { useJournalToday } from '../lib/journal'
import { DatesIcon, GamesIcon, HomeIcon, JournalIcon, NotesIcon, PhotosIcon, SongIcon } from './icons'

const tabs = [
  { to: '/', label: 'Home', icon: HomeIcon },
  { to: '/journal', label: 'Journal', icon: JournalIcon },
  { to: '/photos', label: 'Photos', icon: PhotosIcon },
  { to: '/notes', label: 'Notes', icon: NotesIcon },
  { to: '/song', label: 'Song', icon: SongIcon },
  { to: '/dates', label: 'Dates', icon: DatesIcon },
  { to: '/games', label: 'Games', icon: GamesIcon },
]

export function Layout({ onSignOut }: { onSignOut: () => void }) {
  const { pathname } = useLocation()
  const summarize = useSummarize()
  const yourMove = useOpenGames().data?.some((game) => summarize(game).yourMove)
  const journalWaiting = useJournalToday()?.waitingOnYou
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would reject.
    window.scrollTo(0, 0)
  }, [pathname])

  return (
    <div className="shell">
      <header className="topbar">
        <Link to="/" className="wordmark">
          {SITE_NAME}
        </Link>
        <button className="sign-out" onClick={onSignOut}>
          Sign out
        </button>
      </header>
      <nav className="tabs" aria-label="Main">
        {tabs.map((tab) => (
          <NavLink key={tab.to} to={tab.to} end={tab.to === '/'}>
            {tab.icon}
            <span>{tab.label}</span>
            {tab.to === '/journal' && journalWaiting && <span className="badge">Write</span>}
            {tab.to === '/games' && yourMove && <span className="badge">Your move</span>}
          </NavLink>
        ))}
      </nav>
      <main className="page">
        <Outlet />
      </main>
    </div>
  )
}
