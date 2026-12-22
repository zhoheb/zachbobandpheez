import { useState, type FormEvent } from 'react'
import { RecordSleeve } from '../components/RecordSleeve'
import { SITE_NAME } from '../config'
import { supabase } from '../supabase'

export function Login() {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setProblem('')
    const { error } = await supabase.auth.signInWithPassword({
      email: String(form.get('email')).trim(),
      password: String(form.get('password')),
    })
    // On success the whole page is replaced, so there is nothing more to do.
    if (!error) return
    setBusy(false)
    if (error.code === 'invalid_credentials') setProblem('That email and password don’t match. Try again.')
    else if (error.status === 429) setProblem('Too many tries. Wait a minute, then try again.')
    else setProblem('Couldn’t connect. Check your internet and try again.')
  }

  return (
    <main className="login">
      <RecordSleeve />
      <h1>{SITE_NAME}</h1>
      <form onSubmit={submit}>
        <label>
          Email
          <input name="email" type="email" autoComplete="username" autoCapitalize="none" required />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        <p className="problem" role="alert">
          {problem}
        </p>
        <button className="button" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </main>
  )
}
