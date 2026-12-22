import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { supabase } from './supabase'

export type Profile = { id: string; display_name: string }
export type Couple = { me: Profile; partner: Profile | null }

type AuthState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'not-a-member' }
  | { status: 'offline'; retry: () => void }
  | { status: 'ready'; couple: Couple }

const AuthContext = createContext<AuthState>({ status: 'loading' })
export const useAuth = () => useContext(AuthContext)

const CoupleContext = createContext<Couple | null>(null)
export const CoupleProvider = CoupleContext.Provider

/** The two people. Only usable on pages behind sign-in. */
export function useCouple() {
  const couple = useContext(CoupleContext)
  if (!couple) throw new Error('useCouple needs a signed-in page')
  return couple
}

export function AuthProvider({ children }: { children: ReactNode }) {
  // undefined: still checking this device for a saved sign-in. null: signed out.
  const [userId, setUserId] = useState<string | null | undefined>(undefined)
  const [profiles, setProfiles] = useState<{ for: string; list: Profile[] | 'failed' } | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserId(session?.user.id ?? null)
    })
    return () => data.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (!userId) return
    let current = true
    supabase
      .from('profiles')
      .select('id, display_name')
      .then(({ data, error }) => {
        if (current) setProfiles({ for: userId, list: error ? 'failed' : data })
      })
    return () => {
      current = false
    }
  }, [userId, attempt])

  return <AuthContext.Provider value={read()}>{children}</AuthContext.Provider>

  function read(): AuthState {
    if (userId === undefined) return { status: 'loading' }
    if (userId === null) return { status: 'signed-out' }
    if (profiles?.for !== userId) return { status: 'loading' }
    if (profiles.list === 'failed') {
      return {
        status: 'offline',
        retry: () => {
          setProfiles(null)
          setAttempt((n) => n + 1)
        },
      }
    }
    const me = profiles.list.find((p) => p.id === userId)
    if (!me) return { status: 'not-a-member' }
    return { status: 'ready', couple: { me, partner: profiles.list.find((p) => p.id !== userId) ?? null } }
  }
}
