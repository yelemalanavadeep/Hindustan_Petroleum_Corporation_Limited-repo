# How to open the Administrator Console (admin panel)

Address: **http://localhost:5173/admin.html**  (live site: https://YOUR-APP.vercel.app/admin.html)
Sign in with the **email + password** of the Supabase user you made the administrator. (Staff use the normal page at http://localhost:5173.)

## One-time setup (in this order)
1. **.env.local** in this folder (same folder as package.json):
   ```
   VITE_SUPABASE_URL=https://YOUR-PROJECT-REF.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_xxxxxxxx
   ```
2. **Database** (Supabase > SQL Editor): run `supabase/migrations/0001` ... `0008` in order (skip any you already ran; 0008 is new and safe to re-run).
3. **Admin user**: Supabase > Authentication > Users > Add user (email + password, Auto Confirm). Then edit your email in `supabase/ADMIN_SETUP.sql` and run it in the SQL Editor. The last query must show `ADMIN001 | ADMIN | true | ACTIVE | false`.
4. **Backend functions** (terminal in this folder):
   ```
   npx supabase login
   npx supabase link --project-ref YOUR-PROJECT-REF
   npx supabase secrets set ALLOWED_ORIGINS=http://localhost:5173 BP_HASH_PEPPER=any-long-random-text-32-chars-or-more
   npx supabase functions deploy
   ```
   (When it asks "Yes / No", press the left arrow to pick Yes, then Enter. Do NOT set BP_SECRET_KEY: Supabase supplies the right key automatically.)
5. **Run the site**: `npm install` then `npm run dev`.
6. Open http://localhost:5173/admin.html and sign in. First time: scan the QR code with Google Authenticator, enter the 6-digit code, save the recovery codes. The dashboard opens.

## If sign-in shows an error (the red box now names the real cause)
| Message | Fix |
|---|---|
| permission denied for table ... | Run `supabase/migrations/0008_service_role_access.sql` |
| no profiles row for auth id | Run `supabase/ADMIN_SETUP.sql` with your email |
| This account cannot be used right now | Run `supabase/ADMIN_SETUP.sql` again |
| Cannot reach the server | Deploy functions (step 4) and set ALLOWED_ORIGINS to your exact site address |
| Incorrect email or password | Reset the password in Supabase > Authentication > Users |
| Not connected to Supabase | Fix .env.local, then restart `npm run dev` |

After changing anything inside `supabase/functions`, run `npx supabase functions deploy` again.

## Creating accounts (Owner, Manager, Accountant, Employee)
Admin console > Users & accounts > Create account.
- **Your own User ID + password:** fill name, role, User ID (employees: blank = next EMPxxx) and a Password (10+ characters, letters and digits, not containing the User ID), then click **Create with this User ID & password**. The account is active at once.
- **Setup code:** leave Password blank and click **Create and issue setup code**. Give the code to the person; they set their own password on the staff page ("I have a setup code").
- **Change later:** on any row, **Set password** (new password now) and **Change ID** (new User ID). Both end that person's old sessions.
After changing the backend, run: `npx supabase functions deploy`
