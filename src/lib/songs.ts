import { supabase } from '../supabase'
import type { Track } from './types'

const cache = new Map<string, Track[]>()

/** Searches Apple's catalogue through the database (see search_songs in supabase/migrations). */
export async function searchSongs(term: string): Promise<Track[]> {
  const key = term.trim().toLowerCase()
  const known = cache.get(key)
  if (known) return known
  const { data, error } = await supabase.rpc('search_songs', { term: key })
  const tracks: Track[] = error ? await searchDirectly(key) : data
  cache.set(key, tracks)
  return tracks
}

/** Backup for when the database can't reach Apple. Works on computers but not on iPhones. */
async function searchDirectly(term: string): Promise<Track[]> {
  const query = new URLSearchParams({ term, media: 'music', entity: 'song', limit: '8' })
  const response = await fetch(`https://itunes.apple.com/search?${query}`)
  if (!response.ok) throw new Error(`Song search answered ${response.status}`)
  const { results } = await response.json()
  return results
    .filter((r: any) => r.trackId && r.artworkUrl100 && r.trackViewUrl)
    .map((r: any) => ({
      track_id: r.trackId,
      title: r.trackName,
      artist: r.artistName,
      album: r.collectionName ?? null,
      artwork_url: r.artworkUrl100,
      track_url: r.trackViewUrl,
    }))
}
