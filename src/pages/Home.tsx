import { Link } from 'react-router-dom'
import { useCouple } from '../auth'
import { LoveCounter } from '../components/LoveCounter'
import { RecordSleeve } from '../components/RecordSleeve'
import { when } from '../lib/format'
import { GAMES, useOpenGames, useSummarize } from '../lib/games'
import { useJournalToday } from '../lib/journal'
import { photoLinks, thumbPath } from '../lib/photos'
import type { Note, Photo, Song } from '../lib/types'
import { usePartnerHere, useTable } from '../live'
import { supabase } from '../supabase'

const newest = (table: 'notes' | 'photos') =>
  supabase.from(table).select('*').order('created_at', { ascending: false }).limit(1).maybeSingle().throwOnError()

export function Home() {
  const { me, partner } = useCouple()
  const partnerHere = usePartnerHere()
  const nameOf = (id: string) => (id === me.id ? 'You' : (partner?.display_name ?? ''))

  const songs = useTable('songs', async () => {
    const { data: today } = await supabase.rpc('song_day').throwOnError()
    const { data } = await supabase.from('songs').select('*').eq('song_date', today).throwOnError()
    return data as Song[]
  })
  const note = useTable('notes', async () => (await newest('notes')).data as Note | null)
  const photo = useTable('photos', async () => {
    const latest = (await newest('photos')).data as Photo | null
    if (!latest) return null
    const path = thumbPath(latest.storage_path)
    return { ...latest, url: (await photoLinks([path]))[path] }
  })
  const journal = useJournalToday()
  const ideas = useTable('date_ideas', async () => {
    const { data, count } = await supabase
      .from('date_ideas')
      .select('title', { count: 'exact' })
      .is('done_on', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .throwOnError()
    return { newest: data[0]?.title as string | undefined, count: count ?? 0 }
  })
  const summarize = useSummarize()
  const games = useOpenGames().data?.map((game) => ({ game, ...summarize(game) }))
  // A game waiting on the reader comes before one waiting on the other person.
  const next = games?.find((g) => g.yourMove) ?? games?.[0]

  // The other person's pick is the surprise, so it gets the big spot.
  const theirs = songs.data?.find((s) => s.picker_id !== me.id)
  const mine = songs.data?.find((s) => s.picker_id === me.id)
  const song = theirs ?? mine

  return (
    <>
      <h1 className="greeting">Hi, {me.display_name}</h1>
      {partnerHere && <p className="here">{partner!.display_name} is here right now</p>}
      <LoveCounter />
      <div className="home">
        <Link to="/song" className="song-card">
          <RecordSleeve artworkUrl={song?.artwork_url} />
          {song ? (
            <>
              <p className="picked-by">{nameOf(song.picker_id)} picked</p>
              <h2>{song.title}</h2>
              <p>{song.artist}</p>
              {song.message && <p className="handwritten">{song.message}</p>}
              {theirs && mine && (
                <p className="also">
                  You picked {mine.title} by {mine.artist}
                </p>
              )}
            </>
          ) : (
            <>
              <h2>Song of the day</h2>
              <p>{songs.data ? 'Nobody has picked one yet' : '\u00a0'}</p>
            </>
          )}
        </Link>
        <Link to="/journal" className="journal-card">
          <h2>Journal</h2>
          {journal?.prompt && <p className="journal-question">{journal.prompt.prompt}</p>}
          <p>{journal ? journalStatus(journal, partner?.display_name ?? '') : '\u00a0'}</p>
        </Link>
        <Link to="/notes" className="paper">
          <h2>Latest note</h2>
          {note.data && (
            <>
              <p className="handwritten clipped">{note.data.body}</p>
              <p className="byline">
                {nameOf(note.data.author_id)}, {when(note.data.created_at)}
              </p>
            </>
          )}
          {note.data === null && <p>No notes yet</p>}
        </Link>
        <Link to="/photos" className="polaroid">
          {photo.data?.url ? (
            <img src={photo.data.url} alt={photo.data.caption ?? 'Latest photo'} />
          ) : (
            <div className="polaroid-window" />
          )}
          {photo.data ? (
            <>
              {photo.data.caption && <p className="handwritten">{photo.data.caption}</p>}
              <p className="byline">
                {nameOf(photo.data.uploader_id)}, {when(photo.data.created_at)}
              </p>
            </>
          ) : (
            <p>{photo.data === null ? 'No photos yet' : '\u00a0'}</p>
          )}
        </Link>
        <Link to="/dates" className="dates-card">
          <h2>Date ideas</h2>
          {ideas.data?.newest && <p className="journal-question">{ideas.data.newest}</p>}
          <p>
            {!ideas.data
              ? '\u00a0'
              : ideas.data.count === 0
                ? 'Nothing planned yet. Add an idea.'
                : ideas.data.count === 1
                  ? '1 idea on the list'
                  : `${ideas.data.count} ideas on the list`}
          </p>
        </Link>
        <Link to={next ? GAMES[next.game.type].path : '/games'} className="game-strip">
          <Discs />
          <div>
            <h2>{next ? GAMES[next.game.type].name : 'Games'}</h2>
            <p>{next ? next.text : games ? 'No game going right now' : '\u00a0'}</p>
          </div>
        </Link>
      </div>
    </>
  )
}

function journalStatus(today: NonNullable<ReturnType<typeof useJournalToday>>, them: string) {
  if (!today.prompt) return today.yourTurn ? 'You’re writing today’s prompt' : `Waiting for ${them}’s prompt`
  if (!today.written) return today.partnerWritten ? `${them} has written. Your turn to answer.` : 'Nobody has answered yet'
  return today.partnerWritten ? `Read what ${them} wrote` : `You’ve answered. Waiting for ${them}.`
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
