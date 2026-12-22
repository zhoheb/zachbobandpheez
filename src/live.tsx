import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useCouple } from './auth'
import { supabase } from './supabase'

export const TABLES = ['photos', 'notes', 'songs', 'games', 'journal_prompts', 'date_ideas', 'love_days'] as const
type Table = (typeof TABLES)[number]

type Live = { versions: Record<Table, number>; partnerHere: boolean }
const LiveContext = createContext<Live | null>(null)

/** Keeps one live connection open for the whole site. */
export function LiveProvider({ children }: { children: ReactNode }) {
  const { me, partner } = useCouple()
  const [versions, setVersions] = useState(() => Object.fromEntries(TABLES.map((t) => [t, 0])) as Record<Table, number>)
  const [here, setHere] = useState<string[]>([])

  useEffect(() => {
    const bump = (...tables: readonly Table[]) =>
      setVersions((v) => ({ ...v, ...Object.fromEntries(tables.map((t) => [t, v[t] + 1])) }))

    const changes = supabase.channel('changes')
    for (const table of TABLES) {
      changes.on('postgres_changes', { event: '*', schema: 'public', table }, () => bump(table))
    }
    // Changes only start arriving once the database feed is confirmed, a moment after
    // joining. Check everything then, and again after any dropped connection.
    changes
      .on('system', {}, (message: { status?: string }) => {
        if (message.status === 'ok') bump(...TABLES)
      })
      .subscribe()

    const presence = supabase.channel('couple', { config: { private: true, presence: { key: me.id } } })
    presence
      .on('presence', { event: 'sync' }, () => setHere(Object.keys(presence.presenceState())))
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') void presence.track({})
        else setHere([])
      })

    // A day you come by is worth a point. The database counts each day once.
    const visit = () => void supabase.rpc('record_visit').then()
    visit()

    // Phones cut the connection when the screen locks. Catch up on return.
    const catchUp = () => {
      if (document.visibilityState !== 'visible') return
      visit()
      bump(...TABLES)
    }
    document.addEventListener('visibilitychange', catchUp)
    window.addEventListener('online', catchUp)
    // Live messages aren't guaranteed to arrive, and a missed one would stall a game.
    const checkGames = setInterval(() => {
      if (document.visibilityState === 'visible') bump('games')
    }, 20_000)
    return () => {
      clearInterval(checkGames)
      document.removeEventListener('visibilitychange', catchUp)
      window.removeEventListener('online', catchUp)
      void supabase.removeChannel(changes)
      void supabase.removeChannel(presence)
    }
  }, [me.id])

  const partnerHere = partner !== null && here.includes(partner.id)
  return <LiveContext.Provider value={{ versions, partnerHere }}>{children}</LiveContext.Provider>
}

function useLive() {
  const live = useContext(LiveContext)
  if (!live) throw new Error('useLive needs a LiveProvider')
  return live
}

export const usePartnerHere = () => useLive().partnerHere

/**
 * Loads something from one or more tables, and loads it again whenever they change
 * for either of you. The last good answer stays on screen in the meantime.
 */
export function useTable<T>(
  table: Table | readonly Table[],
  load: () => Promise<T>,
  key: unknown = null,
  /** Lets an answer that arrives late be ignored when a newer one is already on screen. */
  isOlder?: (next: T, current: T) => boolean,
) {
  const { versions } = useLive()
  const version = [table].flat().reduce((sum, t) => sum + versions[t], 0)
  const [data, setData] = useState<T>()
  const [failed, setFailed] = useState(false)
  const latest = useRef(0)
  const loader = useRef(load)
  loader.current = load
  const older = useRef(isOlder)
  older.current = isOlder

  const show = useCallback((next: T) => {
    setData((current) => (current !== undefined && older.current?.(next, current) ? current : next))
  }, [])

  const reload = useCallback(async () => {
    const turn = ++latest.current
    try {
      const result = await loader.current()
      if (turn !== latest.current) return
      show(result)
      setFailed(false)
    } catch {
      if (turn === latest.current) setFailed(true)
    }
  }, [show])

  useEffect(() => {
    void reload()
    return () => {
      latest.current++
    }
  }, [reload, version, key])

  return { data, failed: failed && data === undefined, reload, show }
}
