#!/usr/bin/env node
// Part 1 audit: READ-ONLY. Inspects this project's files and reports what is actually there, so the written
// audit in docs/part1/ can be re-checked at any time instead of trusted. It never writes, deletes or contacts anything.
//   node scripts/part1-audit.mjs          human-readable report
//   node scripts/part1-audit.mjs --json   machine-readable report
// Each check returns: id, title, status (FINDING = a gap/risk, OK = fine, INFO = fact), evidence.
import {readFileSync,existsSync,readdirSync,statSync} from 'node:fs';
import {join,dirname,relative} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT=join(dirname(fileURLToPath(import.meta.url)),'..');
const rd=p=>existsSync(join(ROOT,p))?readFileSync(join(ROOT,p),'utf8'):'';
const SKIP=new Set(['node_modules','dist','.git','data']);
function walk(dir,out=[]){
 if(!existsSync(dir))return out;
 for(const n of readdirSync(dir)){if(SKIP.has(n))continue;const p=join(dir,n),s=statSync(p);s.isDirectory()?walk(p,out):out.push(p)}
 return out}
const files=d=>walk(join(ROOT,d)).map(p=>relative(ROOT,p).split('\\').join('/'));
const grepFiles=(list,re)=>list.filter(f=>re.test(rd(f)));
const SRC=[...files('src'),...files('server'),...files('scripts').filter(f=>!f.endsWith('part1-audit.mjs'))];
const SQL=files('supabase/migrations').filter(f=>f.endsWith('.sql'));
const pkg=JSON.parse(rd('package.json')||'{}');
const checks=[];
const add=(id,title,status,evidence)=>checks.push({id,title,status,evidence});

// 1. Roles that really exist in the code
{const m=/export const ROLES=\[([^\]]*)\]/.exec(rd('server/auth.mjs')),roles=m?m[1].split(',').map(s=>s.replace(/['"\s]/g,'')).filter(Boolean):[];
 const dbRole=/export type Role=([^;\n]*)/.exec(rd('src/db.ts')),ui=dbRole?dbRole[1].split('|').map(s=>s.replace(/['"\s]/g,'')):[];
 const hasAdmin=[...roles,...ui].some(r=>/^ADMIN/i.test(r));
 add('ROLES','Roles defined by the server and by the browser type',hasAdmin?'OK':'FINDING',
  `server ROLES=[${roles}] ; src/db.ts Role=[${ui}] ; ${hasAdmin?'an ADMIN role exists':'there is NO Administrator role, so there is no separate Admin Panel route either'}`)}

// 2. Admin / owner panel routes
{const app=rd('src/App.tsx'),admin=/path="\/admin/i.test(app),acc=/path="\/accounts"[^\n]*<G r=\{\['OWNER'\]\}/.test(app);
 add('ADMIN_PANEL','Is there a separate Admin Panel?',admin?'OK':'FINDING',
  admin?'an /admin route exists':`no /admin route. The closest feature is /accounts (Account Management), restricted to OWNER: ${acc}`)}

// 3. Two-step authentication
{const hits=grepFiles([...SRC,...SQL],/\b(totp|mfa|two[- ]step|2fa|authenticator|otpauth|recovery code)/i);
 add('MFA','Admin two-step authentication implemented?',hits.length?'INFO':'FINDING',
  hits.length?'mentions found in: '+hits.join(', '):'no TOTP/MFA/two-step code exists in src, server, scripts or supabase (docs/OPERATIONS.md only lists it as a plan)')}

// 4. Supabase client used by the website?
{const dep=!!(pkg.dependencies&&pkg.dependencies['@supabase/supabase-js']),use=grepFiles(files('src'),/from ['"]@supabase\/|createClient\(/);
 add('SUPABASE_CLIENT','Does the website use Supabase today?',dep&&use.length?'OK':'FINDING',
  `@supabase/supabase-js in package.json: ${dep}; src files that import a Supabase client: ${use.length?use.join(', '):'none'}; supabase/functions (Edge Functions) exists: ${existsSync(join(ROOT,'supabase/functions'))}`)}

// 5. Runtime dependency on a local Node server
{const vite=rd('vite.config.ts'),proxy=/proxy/.test(vite),api=grepFiles(files('src'),/['"`]\/api\//);
 add('LOCAL_SERVER','Does the site need "npm run server" to work?',proxy||api.length?'FINDING':'OK',
  `vite dev proxy to a local port: ${proxy}; src files calling relative /api/ routes: ${api.join(', ')||'none'}; script "server": ${pkg.scripts?.server||'none'}`)}

// 6. Browser storage
{const src=files('src'),ls=src.flatMap(f=>(rd(f).match(/(localStorage|sessionStorage|indexedDB)\.[a-zA-Z]+\(?['"]?([A-Za-z_0-9]*)/g)||[]).map(x=>f+': '+x));
 const keys=[...new Set((rd('src/db.ts')+rd('src/App.tsx')).match(/'bp_[a-z0-9_]+'/g)||[])];
 add('BROWSER_STORAGE','Business data kept in the browser',ls.length?'FINDING':'OK',
  `${ls.length} storage calls; keys: ${keys.join(', ')||'none'}; all business records live in one JSON value under the main key`)}

// 7. Which record types exist only in the browser
{const m=/export interface DB\{([^}]*)\}/.exec(rd('src/db.ts')),core=m?m[1].split(';').map(s=>s.split(':')[0].trim()).filter(Boolean):[];
 const ext=[...new Set((rd('src/db.ts').match(/d\.([a-zA-Z]+)\|\|=\[\]/g)||[]).map(s=>s.slice(2,s.indexOf('|'))))];
 add('LOCAL_COLLECTIONS','Record collections stored only in the browser',core.length||ext.length?'FINDING':'INFO',
  `core: ${core.join(', ')} ; added by ensure(): ${ext.join(', ')} ; plus settings object`)}

// 8. Per-device ID generators (collide when data from two devices is merged)
{const gen=[...new Set((rd('src/db.ts').match(/'([A-Z]{3,4})-'\+String\(.{0,40}?length\+1\)/g)||[]).map(s=>s.match(/'([A-Z]+)-'/)[1]))];
 add('LOCAL_IDS','Record IDs are per-device counters',gen.length?'FINDING':'OK',
  `${gen.length} prefixes generated as "<PREFIX>-" + (array length + 1): ${gen.join(', ')}. Two devices both create e.g. ${gen[0]||'TXN'}-000001, so IDs cannot be used to merge or de-duplicate`)}

// 9. Records reference people by editable User ID text
{const t=/empId:string/.test(rd('src/db.ts')),rn=/renameUserLocal/.test(rd('src/db.ts'));
 add('ID_COUPLING','Business records point at the editable User ID text',t?'FINDING':'OK',
  `Tx/Att use empId:string = the User ID. Change User ID rewrites records only in the browser that runs renameUserLocal (${rn}); other devices keep the old ID, so an employee's own history stops matching`)}

// 10. Password hash format vs what Supabase Auth can import
{const scrypt=/scrypt\$/.test(rd('server/auth.mjs')),sha=/sha-?256/i.test(rd('src/db.ts'));
 add('HASH_FORMAT','Existing password hash format',scrypt?'FINDING':'INFO',
  `server stores "scrypt$<salt>$<hash>" (Node scrypt). Supabase Auth imports only bcrypt or argon2 hashes, so these cannot be carried over; old browser-only SHA-256/PBKDF2 hashes ${sha?'are referenced':'are no longer in src'}`)}

// 11. Original SQLite file
{const found=files('.').filter(f=>/\.(sqlite|sqlite3|db)(-wal|-shm)?$/.test(f)||/auth\.sqlite/.test(f));
 add('SQLITE_FILE','Is the real accounts database in the ZIP?',found.length?'INFO':'FINDING',found.length?found.join(', '):'no .sqlite file present (data/ is git-ignored); no account has been or can be migrated from this ZIP')}

// 12. Money type on the Node side
{const real=/rate REAL/.test(rd('server/auth.mjs'));
 add('MONEY_TYPE','Rates stored as floating point in the Node/SQLite store',real?'FINDING':'OK',real?'fuel_rates.rate and rate_history use REAL (binary float); the Supabase schema uses numeric(10,2)':'no REAL columns')}

// 13. Supabase schema coverage of the transaction the UI records
{const t=rd('supabase/migrations/0001_schema.sql'),tx=/create table public\.transactions\(([\s\S]*?)\);\s*create index/.exec(t),cols=tx?tx[1]:'';
 const need=['vehicle','reg','notes','nozzle','pay'].map(k=>[k,new RegExp('\\b'+(k==='reg'?'registration|reg\\b':k==='pay'?'payment':k)).test(cols)]);
 const missing=need.filter(([,ok])=>!ok).map(([k])=>k);
 add('SCHEMA_GAP','Supabase transactions table vs the fields the UI saves',missing.length?'FINDING':'OK',
  missing.length?`0001_schema.sql transactions has no column for: ${missing.join(', ')}`:'all present')}

// 14. Which business tables exist in Supabase SQL at all
{const all=SQL.map(rd).join('\n'),tbl=[...all.matchAll(/create table (?:if not exists )?public\.([a-z_]+)/g)].map(m=>m[1]);
 const need=['attendance','deliveries','tank_dips','expenses','reconciliations','nozzle_readings','settings','nozzles','attendance_corrections','shift_assignments'];
 const missing=need.filter(n=>!tbl.includes(n));
 add('SCHEMA_COVERAGE','Business tables present in the SQL migrations',missing.length?'FINDING':'OK',
  `present: ${tbl.join(', ')} ; missing: ${missing.join(', ')}`)}

// 15. Public (anon) account lookup in SQL
{const all=SQL.map(rd).join('\n'),pub=/function public\.login_alias[\s\S]*?grant execute on function public\.login_alias\(text\) to anon/.test(all);
 add('PUBLIC_LOOKUP','Pre-login User ID lookup callable without signing in',pub?'FINDING':'OK',
  pub?'0003_user_management.sql grants login_alias(text) to anon. It returns the internal sign-in alias for an existing ID and a different-looking fake alias for unknown IDs, so it is an unauthenticated account lookup/enumeration oracle':'none')}

// 15b. Direct writes to Supabase's auth schema
{const all=SQL.map(rd).join('\n'),w=/(update auth\.users|delete from auth\.(sessions|refresh_tokens))/i.test(all);
 add('AUTH_SCHEMA_WRITES','SQL functions that write into the managed auth schema',w?'FINDING':'OK',
  w?'0003 _bp_kill_login updates auth.users and deletes from auth.sessions / auth.refresh_tokens. That schema is managed by Supabase Auth and its internals can change; use the Auth Admin API from an Edge Function instead':'none')}

// 15c. Terminal-only provisioning
{const t=files('scripts').filter(f=>/supabase-admin|provision/.test(f));
 add('TERMINAL_ADMIN','Routine account creation / password reset needs a terminal',t.length?'FINDING':'OK',
  `Supabase accounts are created and reset by ${t.join(', ')} using the service-role key on a computer; the Node server path needs "npm run auth:*"`)}

// 16. Two onboarding mechanisms in the login UI
{const login=rd('src/pages.tsx'),forgot=/Forgot password\?/.test(login),issues=grepFiles(files('src').filter(f=>/pages/.test(f)),/issueResetCode\(|issueSetupCode\(/);
 add('DEAD_FLOW','"Forgot password" screen needs a reset code that no screen can issue',forgot&&!issues.length?'FINDING':'OK',
  `Login offers Forgot password: ${forgot}; pages that can issue a reset/setup code: ${issues.join(', ')||'none (the owner panel issues temporary passwords instead)'}. Setup/reset-code routes still exist on the server`)}

// 17. Rate limiting scope
{const a=rd('server/auth.mjs'),perAccount=/failed_attempts/.test(a),perIp=/remoteAddress|x-forwarded-for/i.test(rd('server/index.mjs')+a);
 add('RATE_LIMIT','Login throttling',perIp?'OK':'FINDING',`per-account lockout: ${perAccount}; per-IP throttling: ${perIp}. An attacker can lock any known account for 15 minutes; guessing across many accounts is not throttled`)}

// 18. Login response distinguishes account states before the password is checked
{const a=rd('server/auth.mjs'),leak=/SETUP_REQUIRED/.test(a)&&/if\(a\.status==='INVITED'\|\|a\.status==='PASSWORD_SETUP_REQUIRED'\)throw/.test(a);
 add('ENUMERATION','Login answers differently for not-yet-activated IDs',leak?'FINDING':'OK',leak?'login() throws SETUP_REQUIRED (403) before any password check, which confirms that the ID exists':'uniform')}

// 19. Tests present and whether they cover the browser UI
{const t=files('tests').filter(f=>f.endsWith('.test.mjs')),ui=grepFiles(t,/jsdom|playwright|puppeteer|react-dom\/test|@testing-library/i);
 add('TESTS','Automated tests',ui.length?'OK':'INFO',`${t.length} test files (Node auth server, money maths, scripts against a mock Supabase). Browser/UI tests: ${ui.length?ui.join(', '):'none'}. Real Postgres/RLS tests: none`)}

// 20. Documentation that contradicts the code
{const readme=rd('README.md'),acc=rd('ACCOUNTS.md'),claims=[];
 if(/SHA-256 hashed client-side/.test(readme))claims.push('README.md says passwords are SHA-256 hashed client-side (the browser no longer holds passwords)');
 if(/npm run auth:init\` \(prints one-time setup codes\)/.test(acc)||/one-time setup codes/.test(acc.split('**Update:**')[0]||''))claims.push('ACCOUNTS.md describes setup-code activation as the main flow (UI now uses temporary passwords)');
 if(/data lives in browser localStorage/.test(readme))claims.push('README.md says all data lives in browser localStorage (true for business data, not for accounts/rates)');
 add('STALE_DOCS','Documentation that no longer matches the code',claims.length?'FINDING':'OK',claims.join(' | ')||'none detected')}

// 21. Build tooling facts
{add('BUILD','Build and hosting facts','INFO',
  `scripts: ${Object.keys(pkg.scripts||{}).join(', ')} ; router: ${/HashRouter/.test(rd('src/main.tsx'))?'HashRouter (works on static hosting without rewrite rules)':'BrowserRouter'} ; node engines: ${pkg.engines?.node} ; rollup override: ${pkg.overrides?.rollup||'none'} ; vercel.json: ${existsSync(join(ROOT,'vercel.json'))}`)}

const counts={FINDING:0,OK:0,INFO:0};for(const c of checks)counts[c.status]++;
if(process.argv.includes('--json'))console.log(JSON.stringify({checks,counts},null,1));
else{
 console.log('BHARATH PETROLEUM - Part 1 project audit (read-only)\n');
 for(const c of checks)console.log(`[${c.status.padEnd(7)}] ${c.id}: ${c.title}\n          ${c.evidence}\n`);
 console.log(`Summary: ${counts.FINDING} findings, ${counts.OK} ok, ${counts.INFO} informational`)}
