# Our site

A private site for two people. React, TypeScript and Vite, with Supabase behind it, on GitHub Pages.

First time here? Follow [SETUP.md](SETUP.md).

| Command | What it does |
|---|---|
| `npm run dev` | Runs the site on your computer |
| `npm run build` | Type-checks and builds into `dist` |
| `npm run check:live` | Checks the real Supabase project is closed to strangers (only reads) |
| `npm run test:security` | Tests every access rule |
| `npm run test:app` | Signs in and visits every page in Chrome, at phone and laptop sizes |

The two tests need Docker and a local Supabase, started with `npx supabase start`.
They erase that local database and refuse to run against the real one.

- Site name: `src/config.ts` and `<title>` in `index.html`
- Colors: top of `src/styles.css`
- Database: add a new file in `supabase/migrations` for each change, and run it in the SQL Editor
