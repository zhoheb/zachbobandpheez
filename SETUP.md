# Setup

About 20 minutes. Do the parts in order. Button names were checked against the
Supabase and GitHub docs in December 2026 and may move a little.

## 1. Supabase

### Create the project

1. Go to <https://supabase.com/dashboard> and choose **New project**.
2. Pick the **Free** plan, any name, and a region between the two of you.
3. Save the database password in your password manager. The site never uses it.
4. If you see **Automatically expose new tables**, leave it unticked. The setup SQL works either way.
5. Wait until the project finishes setting up.

### Create the tables and security rules

1. Open **SQL Editor** and start a new query.
2. Paste in all of `supabase/migrations/20261222000000_foundation.sql`.
3. Press **Run**. You should see "Success. No rows returned".

4. Do the same with `supabase/migrations/20261222120000_games_and_song_search.sql`,
   then `supabase/migrations/20261222210000_more_games.sql`,
   then `supabase/migrations/20261222230000_journal_dates_love.sql`,
   then `supabase/migrations/20261224200000_eleven_one.sql`.

Run each file once only, in that order. If one fails, nothing from it is kept, so you can fix the problem and run it again.

Song of the day and the journal change over at midnight in `America/New_York`. To use another time zone,
change that name in the `song_day` function (first file) and the `love_score` function (the journal file) before you run them.

### Create the two accounts

1. Open **Authentication > Users**, then **Add user > Create new user**.
2. Enter your email and a strong password, and tick **Auto Confirm User**.
3. Do the same for the second person. You can use their real email: ticking that box means no email is sent.
4. Back in **SQL Editor**, run this with the four capitalised parts filled in:

```sql
insert into public.profiles (id, slot, display_name)
select u.id, p.slot, p.name
from (values
  (1, 'ZACH_EMAIL', 'Zach'),
  (2, 'THEIR_EMAIL', 'THEIR_NAME')
) as p (slot, email, name)
join auth.users u on u.email = lower(p.email)
returning slot, display_name;
```

It must return **two rows**. If one is missing, that email doesn't match the account.
Run `delete from public.profiles;` and try again.

### Close the door

Open **Authentication > Sign In / Providers**:

- Turn **off** "Allow new users to sign up".
- Keep "Allow anonymous sign-ins" **off**.
- Keep the **Email** provider itself **on**. Turning it off would lock you both out.

Save the changes.

### Copy two values

Open your project, click **Connect** in the bar at the top, and copy:

- the project URL, like `https://abcdefgh.supabase.co`, with nothing after `.co`.
  The `abcdefgh` part is also in your browser's address bar, after `/project/`.
- the **publishable** key, which starts with `sb_publishable_` (also under **Settings > API Keys**)

Never copy the secret key (`sb_secret_...`) into this project. The build stops if you do.

## 2. Try it on your computer

You need Node 22 or newer.

```sh
cp .env.example .env.local     # then paste in the two values
npm install
npm run check:live             # every line should say PASS
npm run dev                    # open the address it prints
```

Sign in with both accounts before going on.

## 3. GitHub Pages

1. Create a **public**, empty repository. Free GitHub Pages does not work from a private one.
   Your photos, notes and passwords are never in the repository.
2. In the repository, open **Settings > Pages** and set **Source** to **GitHub Actions**.
3. Open **Settings > Secrets and variables > Actions**, choose the **Variables** tab, and add:

   | Name | Value |
   |---|---|
   | `VITE_SUPABASE_URL` | your project URL |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | your publishable key |

4. Push the code to the `main` branch:

```sh
git init -b main
git add .
git commit -m "Build the site foundation"
git remote add origin https://github.com/zhoheb/zachbobandpheez.git
git push -u origin main
```

5. Watch the **Actions** tab. When it turns green, the site is at `https://zhoheb.github.io/zachbobandpheez/`.

If you add or change a variable later, open **Actions > Deploy to GitHub Pages > Run workflow**.

On each phone, open the site and use **Share > Add to Home Screen**.

## Looking after it

**Forgotten password.** Run this in the SQL Editor:

```sql
update auth.users
set encrypted_password = extensions.crypt('NEW_PASSWORD_HERE', extensions.gen_salt('bf'))
where email = lower('THEIR_EMAIL');
```

**"Can't connect" on the site.** Free projects can pause after a quiet week. Open the
Supabase dashboard and resume the project. Nothing is lost.

**Who can see what.** Anyone who finds the address can see the sign-in page, including the
site name. Everything else needs one of your two accounts.
