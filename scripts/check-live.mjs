// Checks your real Supabase project from the outside, as a stranger would see it.
// It only reads. Run it with: npm run check:live
const url = process.env.VITE_SUPABASE_URL?.replace(/\/+$/, '')
const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY
if (!url || !key) {
  console.error('Fill in .env.local first (see .env.example).')
  process.exit(1)
}

const get = (path, init = {}) => fetch(url + path, { ...init, headers: { apikey: key, ...init.headers } })
let failed = false
const report = (ok, text, why) => {
  failed ||= !ok
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${text}${ok ? '' : `\n      ${why}`}`)
}

const settings = await get('/auth/v1/settings')
if (!settings.ok) {
  console.error(`Supabase answered ${settings.status}. Check the URL and key, and that the project isn't paused.`)
  process.exit(1)
}
const auth = await settings.json()
report(auth.disable_signup === true, 'New sign-ups are off', 'Turn off "Allow new users to sign up".')
report(auth.external?.email === true, 'Email sign-in is on', 'Turn the Email provider back on, or neither of you can sign in.')
report(!auth.external?.anonymous_users, 'Anonymous sign-ins are off', 'Turn off "Allow anonymous sign-ins".')

for (const table of ['profiles', 'photos', 'notes', 'songs', 'games', 'game_hands', 'game_secrets', 'journal_prompts', 'journal_entries', 'date_ideas', 'love_days']) {
  const response = await get(`/rest/v1/${table}?select=*&limit=1`)
  const { code } = await response.json()
  // 42501 is "permission denied". Any other answer means the setup SQL did not run as written.
  report(
    code === '42501',
    `Signed-out visitors are refused by ${table}`,
    code === 'PGRST205' ? 'This table does not exist. Run the newest SQL file in supabase/migrations.' : `Unexpected answer: ${response.status} ${code ?? 'data was returned'}`,
  )
}

const actions = {
  search_songs: { term: 'test' },
  create_connect_four: {},
  start_game: { game_type: 'gin_rummy' },
  game_stats: {},
  record_visit: {},
  love_you_more: {},
  love_score: {},
}
for (const [action, args] of Object.entries(actions)) {
  const response = await get(`/rest/v1/rpc/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  })
  const { code } = await response.json()
  report(
    code === '42501',
    `Signed-out visitors are refused by ${action}`,
    code === 'PGRST202' ? 'This does not exist yet. Run the newest SQL file in supabase/migrations.' : `Unexpected answer: ${response.status} ${code ?? ''}`,
  )
}

const files = await get('/storage/v1/object/list/photos', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ prefix: '', limit: 1 }),
})
const listed = files.ok ? await files.json() : []
report(listed.length === 0, 'Signed-out visitors see no photo files', 'The photos bucket is readable.')

process.exit(failed ? 1 : 0)
