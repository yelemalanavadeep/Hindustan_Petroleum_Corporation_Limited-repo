# Login help requests

1. `npm run db:push` (migration 0014).
2. Run `supabase/tests/login_requests_checks.sql` in staging. Expect "ALL LOGIN REQUEST CHECKS PASSED".
3. `supabase functions deploy auth-credential --no-verify-jwt` and `supabase functions deploy admin-recovery --no-verify-jwt`.
4. Deploy the frontend. The ALLOWED_ORIGINS secret must contain your site's address.

Owner handles employees, managers and accountants. A platform Admin handles any account, including the Owner's.
Recovery codes last 60 minutes, setup codes 72 hours. Both work once; 5 wrong tries cancel a code.
