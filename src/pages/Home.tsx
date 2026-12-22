import { Link } from 'react-router-dom'
import { useCouple } from '../auth'
import { RecordSleeve } from '../components/RecordSleeve'

export function Home() {
  const { me, partner } = useCouple()
  return (
    <>
      <h1 className="greeting">Hi, {me.display_name}</h1>
      <div className="home">
        <Link to="/song" className="song-card">
          <RecordSleeve />
          <h2>Song of the day</h2>
          <p>Nothing playing yet</p>
        </Link>
        <Link to="/notes" className="paper">
          <h2>Latest note</h2>
          <p className="handwritten">
            {partner ? `Notes from you and ${partner.display_name} go here.` : 'Your notes go here.'}
          </p>
        </Link>
        <Link to="/photos" className="polaroid">
          <div className="polaroid-window" />
          <h2>Latest photo</h2>
          <p>No photos yet</p>
        </Link>
        <Link to="/games" className="game-strip">
          <Discs />
          <div>
            <h2>Games</h2>
            <p>No game going right now</p>
          </div>
        </Link>
      </div>
    </>
  )
}

function Discs() {
  return (
    <div className="discs" aria-hidden="true">
      {Array.from({ length: 6 }, (_, i) => (
        <i key={i} />
      ))}
    </div>
  )
}
