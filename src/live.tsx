import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useCouple } from './auth'
import { supabase } from './supabase'

const TABLES = ['photos', 'notes', 'songs', 'games'] as const
type Table = (typeof TABLES)[number]

type Live = { versions: Record<Table, number>; partnerHere: boolean }
const LiveContext = createContext<Live | null>(null)

/** Keeps one live connection open for the whole site. */
export function LiveProvider({ children }: { children: ReactNode }) {
  const { me, partner } = useCouple()
  const [versions, setVersions] = useState({ photos: 0, notes: 0, songs: 0, games: 0 })
  const [here, setHere] = useState<string[]>([])

  useEffect(() => {
    const bump = (...tables: readonly Table[]) =>
      setVersions((v) => ({ ...v, ...Object.fromEntries(tables.map((t) => [t, v[t] + 1])) }))

    const changes = supabase.channel('changes')
    for (const table of TABLES) {
      changes.on('postgres_changes', { event: '*', schema: 'public', table }, () => bump(table))
    }
    // Joining again after a dropped connection may mean missed messages, so check everything.
    changes.subscribe((status) => {
      if (status === 'SUBSCRIBED') bump(...TABLES)
    })

    const presence = supabase.channel('couple', { config: { private: true, presence: { key: me.id } } })
    presence
      .on('presence', { event: 'sync' }, () => setHere(Object.keys(presence.presenceState())))
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') void presence.track({})
        else setHere([])
      })

    // Phones cut the connection when the screen locks. Catch up on return.
    const catchUp = () => {
      if (document.visibilityState === 'visible') bump(...TABLES)
    }
    document.addEventListener('visibilitychange', catchUp)
    window.addEventListener('online', catchUp)
    return () => {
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
 * Loads something from a table, and loads it again whenever the table changes
 * for either of you. The last good answer stays on screen in the meantime.
 */
export function useTable<T>(table: Table, load: () => Promise<T>, key: unknown = null) {
  const version = useLive().versions[table]
  const [data, setData] = useState<T>()
  const [failed, setFailed] = useState(false)
  const latest = useRef(0)
  const loader = useRef(load)
  loader.current = load

  const reload = useCallback(async () => {
    const turn = ++latest.current
    try {
      const result = await loader.current()
      if (turn !== latest.current) return
      setData(result)
      setFailed(false)
    } catch {
      if (turn === latest.current) setFailed(true)
    }
  }, [])

  useEffect(() => {
    void reload()
    return () => {
      latest.current++
    }
  }, [reload, version, key])

  /** Shows an answer we already have, and ignores any older load still on its way. */
  const show = useCallback((result: T) => {
    latest.current++
    setData(result)
  }, [])

  return { data, failed: failed && data === undefined, reload, show }
}
