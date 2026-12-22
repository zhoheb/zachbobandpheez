# Our site

A private site for two people. React, TypeScript and Vite, with Supabase behind it, on GitHub Pages.

First time here? Follow [SETUP.md](SETUP.md).

| Command | What it does |
|---|---|
| `npm run dev` | Runs the site on your computer |
| `npm run build` | Type-checks and builds into `dist` |
| `npm run check:live` | Checks the real Supabase project is closed to strangers (only reads) |
| `npm run test:security` | Tests every access rule, plus the journal, date ideas and love counter rules |
| `npm run test:games` | Tests the rules of every game, the win stats and who's online |
| `npm run test:app` | Signs in and visits every page in Chrome, at phone and laptop sizes |
| `npm run test:couple` | Uses the site as two people at once: notes, photos, songs, the journal, date ideas, the love counter and every game |

The `test:` commands need Docker and a local Supabase, started with `npx supabase start`.
Run them one at a time. They erase that local database and refuse to run against the real one.

- Site name: `src/config.ts` and `<title>` in `index.html`
- Colors: top of `src/styles.css`
- Database: add a new file in `supabase/migrations` for each change, and run it in the SQL Editor
