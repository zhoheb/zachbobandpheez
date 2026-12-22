// Shared setup for tests. Uses the throwaway Supabase that `npx supabase start`
// runs on this computer, and refuses to run against anything else.
import { execFileSync } from 'node:child_process'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const raw = execFileSync('npx', ['supabase', 'status', '-o', 'json'], {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'ignore'],
})
const status = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1))

export const url: string = status.API_URL
export const publishableKey: string = status.PUBLISHABLE_KEY
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(url)) {
  throw new Error(`Tests only run against a local Supabase, not ${url}`)
}

const noSession = { auth: { persistSession: false, autoRefreshToken: false } }
export const admin = createClient(url, status.SECRET_KEY, noSession)
export const visitor = () => createClient(url, publishableKey, noSession)

export const password = 'correct-horse-orange'
export type Person = { id: string; email: string; client: SupabaseClient }

/** Creates an account the way the dashboard does, then signs in as it. */
export async function person(name: string): Promise<Person> {
  const email = `${name}-${crypto.randomUUID().slice(0, 8)}@example.test`
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (error) throw error
  const client = visitor()
  const signIn = await client.auth.signInWithPassword({ email, password })
  if (signIn.error) throw signIn.error
  return { id: data.user.id, email, client }
}

/** Empties the local database so that each test file starts clean. */
export async function reset() {
  const must = async (q: PromiseLike<{ error: unknown }>) => {
    const { error } = await q
    if (error) throw error
  }
  await must(admin.from('games').delete().not('id', 'is', null))
  for (const t of ['photos', 'notes', 'songs']) await must(admin.from(t).delete().not('id', 'is', null))
  await must(admin.from('date_ideas').delete().not('id', 'is', null))
  await must(admin.from('journal_prompts').delete().not('day', 'is', null))
  await must(admin.from('profiles').delete().not('id', 'is', null))
}

export async function addProfiles(one: Person, two: Person) {
  const { error } = await admin.from('profiles').insert([
    { id: one.id, slot: 1, display_name: 'Zach' },
    { id: two.id, slot: 2, display_name: 'Sam' },
  ])
  if (error) throw error
}
