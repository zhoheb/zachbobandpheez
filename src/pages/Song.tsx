import { useEffect, useState, type FormEvent } from 'react'
import { useCouple } from '../auth'
import { ConfirmButton } from '../components/ConfirmButton'
import { Cover } from '../components/Cover'
import { Dialog } from '../components/Dialog'
import { LoadFailed } from '../components/LoadFailed'
import { RecordSleeve } from '../components/RecordSleeve'
import { calendarDay } from '../lib/format'
import { searchSongs } from '../lib/songs'
import type { Song as Pick, Track } from '../lib/types'
import { useTable } from '../live'
import { supabase } from '../supabase'

const PAGE = 60

export function Song() {
  const { me, partner } = useCouple()
  const [limit, setLimit] = useState(PAGE)
  const [changing, setChanging] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const songs = useTable(
    'songs',
    async () => {
      const [today, picks] = await Promise.all([
        supabase.rpc('song_day').throwOnError(),
        supabase
          .from('songs')
          .select('*')
          .order('song_date', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(limit + 1)
          .throwOnError(),
      ])
      return { today: today.data as string, picks: picks.data as Pick[] }
    },
    limit,
  )
  if (songs.failed) return <LoadFailed retry={songs.reload} />
  if (!songs.data) return <h1>Song of the day</h1>

  const { today, picks } = songs.data
  const mine = picks.find((s) => s.song_date === today && s.picker_id === me.id)
  const theirs = picks.find((s) => s.song_date === today && s.picker_id !== me.id)
  const past = picks.slice(0, limit).filter((s) => s.song_date !== today)
  const open = past.find((s) => s.id === openId)

  return (
    <>
      <h1>Song of the day</h1>
      <div className="today">
        {theirs ? (
          <SongCard song={theirs} by={`${partner?.display_name} picked`} />
        ) : (
          partner && <p className="waiting">{partner.display_name} hasn’t picked a song today yet.</p>
        )}
        {mine && !changing ? (
          <SongCard song={mine} by="You picked">
            <div className="actions">
              <button className="text-button" onClick={() => setChanging(true)}>
                Change
              </button>
              <ConfirmButton
                label="Remove"
                confirm="Remove song"
                onConfirm={async () => {
                  await supabase.from('songs').delete().eq('id', mine.id)
                  void songs.reload()
                }}
              />
            </div>
          </SongCard>
        ) : (
          <Picker
            current={mine}
            onDone={() => {
              setChanging(false)
              void songs.reload()
            }}
          />
        )}
      </div>

      {past.length > 0 && (
        <section>
          <h2 className="wall-title">Past picks</h2>
          <ul className="wall">
            {past.map((song) => (
              <li key={song.id}>
                <button onClick={() => setOpenId(song.id)} aria-label={`${song.title} by ${song.artist}, ${calendarDay(song.song_date)}`}>
                  <Cover url={song.artwork_url} small />
                </button>
              </li>
            ))}
          </ul>
          {picks.length > limit && (
            <button className="button quiet more" onClick={() => setLimit(limit + PAGE)}>
              Show older songs
            </button>
          )}
        </section>
      )}
      {open && (
        <Dialog label={open.title} onClose={() => setOpenId(null)}>
          <SongCard
            song={open}
            by={`${open.picker_id === me.id ? 'You' : partner?.display_name} picked, ${calendarDay(open.song_date)}`}
          />
        </Dialog>
      )}
    </>
  )
}

function SongCard({ song, by, children }: { song: Pick; by: string; children?: React.ReactNode }) {
  return (
    <article className="song-card">
      <RecordSleeve artworkUrl={song.artwork_url} alt={`Album cover: ${song.album ?? song.title}`} />
      <p className="picked-by">{by}</p>
      <h2>{song.title}</h2>
      <p>{song.artist}</p>
      {song.message && <p className="handwritten">{song.message}</p>}
      <a className="listen" href={song.track_url} target="_blank" rel="noreferrer">
        Listen on Apple Music
      </a>
      {children}
    </article>
  )
}

function Picker({ current, onDone }: { current?: Pick; onDone: () => void }) {
  const [term, setTerm] = useState('')
  const [found, setFound] = useState<{ term: string; tracks: Track[] | 'failed' } | null>(null)
  const [chosen, setChosen] = useState<Track | null>(null)
  const [message, setMessage] = useState(current?.message ?? '')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const wanted = term.trim()
  const searching = wanted.length > 1 && found?.term !== wanted

  // Wait for a pause in typing: Apple allows about 20 searches a minute.
  useEffect(() => {
    if (wanted.length < 2) return
    let current = true
    const timer = setTimeout(() => {
      searchSongs(wanted).then(
        (tracks) => current && setFound({ term: wanted, tracks }),
        () => current && setFound({ term: wanted, tracks: 'failed' }),
      )
    }, 400)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [wanted])

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!chosen) return
    setBusy(true)
    const pick = { ...chosen, message: message.trim() || null }
    const { data, error } = current
      ? await supabase.from('songs').update(pick).eq('id', current.id).select()
      : await supabase.from('songs').insert(pick).select()
    setBusy(false)
    // Nothing changed means the day rolled over, or the pick was removed on another device.
    const saved = !error && data.length > 0
    setFailed(!saved)
    if (saved) onDone()
  }

  if (chosen) {
    return (
      <form className="picker fields" onSubmit={save}>
        <div className="chosen">
          <Cover key={chosen.track_id} url={chosen.artwork_url} small />
          <div>
            <strong>{chosen.title}</strong>
            <span>{chosen.artist}</span>
          </div>
        </div>
        <label>
          Message (optional)
          <textarea rows={2} maxLength={300} value={message} onChange={(e) => setMessage(e.target.value)} />
        </label>
        {failed && (
          <p className="problem" role="alert">
            That didn’t save. Refresh the page, then try again.
          </p>
        )}
        <div className="button-row">
          <button className="button" disabled={busy}>
            {busy ? 'Saving…' : 'Make it my song today'}
          </button>
          <button type="button" className="button quiet" onClick={() => setChosen(null)}>
            Back to search
          </button>
        </div>
      </form>
    )
  }

  const tracks = found?.tracks
  return (
    <div className="picker fields" role="search">
      <label>
        {current ? 'Pick a different song' : 'Pick your song for today'}
        <input
          type="search"
          placeholder="Song or artist"
          autoComplete="off"
          enterKeyHint="search"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
        />
      </label>
      <div aria-live="polite">
        {searching && <p className="searching">Searching…</p>}
        {!searching && wanted.length > 1 && tracks === 'failed' && (
          <p className="problem">Song search isn’t answering. Wait a moment, then change your search.</p>
        )}
        {!searching && wanted.length > 1 && tracks?.length === 0 && <p>No songs found for “{wanted}”.</p>}
      </div>
      {wanted.length > 1 && Array.isArray(tracks) && (
        <ul className="results" aria-label="Songs">
          {tracks.map((track) => (
            <li key={track.track_id}>
              <button onClick={() => setChosen(track)}>
                <Cover url={track.artwork_url} small />
                <span>
                  <strong>{track.title}</strong>
                  <span>{track.artist}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {current && (
        <button className="text-button" onClick={onDone}>
          Keep “{current.title}”
        </button>
      )}
    </div>
  )
}
