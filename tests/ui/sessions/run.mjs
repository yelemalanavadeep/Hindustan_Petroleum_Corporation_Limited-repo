// Real Sessions screens in Chromium (desktop + phone) against the REAL auth-login / auth-session / admin-accounts functions and migrations (PGlite).
// Run: npm run test:ui:sessions   (SHOTS=/dir saves screenshots)
import assert from 'node:assert/strict';import http from 'node:http';import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';
import {database} from '../../sql/supabase-stub.mjs';import {loadFunctions,token,PASSWORD} from '../../sql/edge-runtime.mjs';import {seed,ID} from '../../sql/seed.mjs';import {installFetch} from '../../sql/net-mock.mjs';
const here=import.meta.dirname,root=path.resolve(here,'../../..');
const need=p=>{for(const b of [process.env.PLAYWRIGHT_DIR,process.env.ESBUILD_DIR,root+'/node_modules','/opt/npm-tools/node_modules'].filter(Boolean))try{return createRequire(path.resolve(b)+'/x.js')(p)}catch{}throw new Error(p+' not found')};
const shot=process.env.SHOTS;
await need('esbuild').build({entryPoints:[here+'/harness.tsx'],bundle:true,outfile:here+'/.dist/h.js',format:'iife',jsx:'automatic',nodePaths:[root+'/node_modules'],define:{'process.env.NODE_ENV':'"production"'},logLevel:'error',
 plugins:[{name:'swap',setup(b){b.onResolve({filter:/^\.\/api$/},a=>a.importer.startsWith(root+'/src')?{path:here+'/api.ts'}:undefined);b.onResolve({filter:/^\.\/auth\.js$/},()=>({path:here+'/auth.ts'}));
  b.onResolve({filter:/^\.\/db$/},()=>({path:'db',namespace:'stub'}));b.onLoad({filter:/.*/,namespace:'stub'},()=>({loader:'js',contents:'export {}'}))}}]});
installFetch();const db=await database();await seed(db);
const call=await loadFunctions(db,['auth-login','auth-session','admin-accounts'],{SUPABASE_SERVICE_ROLE_KEY:'sb_secret_TESTSECRETVALUE123456',BP_HASH_PEPPER:'x'.repeat(40),ALLOWED_ORIGINS:'https://app.example'});
const q=async(s,a=[])=>(await db.query(s,a)).rows;
const UA={chrome:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',iphone:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',firefox:'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0'};
const login=async(u,ua,ip)=>{await db.exec("delete from auth_attempts");const r=await call('auth-login','x',{userId:u,password:PASSWORD},{'user-agent':ua,'x-forwarded-for':ip});return JSON.parse(Buffer.from(r.session.access_token.split('.')[1],'base64url')).session_id};
const state={who:ID.emp,sid:null,totpAge:null};
const css=fs.readFileSync(root+'/src/styles.css','utf8').replace(/@tailwind [a-z]+;/g,'');
const server=http.createServer(async(rq,s)=>{
 if(rq.url==='/__totp'){let b='';for await(const c of rq)b+=c;if(JSON.parse(b).code==='123456'){state.totpAge=0;s.statusCode=200}else s.statusCode=400;return s.end('{}')}
 if(rq.url.startsWith('/fn/')){let b='';for await(const c of rq)b+=c;const r=await call(rq.url.slice(4),token(state.who,{sid:state.sid,totpAge:state.totpAge}),JSON.parse(b),{'user-agent':UA.chrome,'x-forwarded-for':'49.37.12.5'});s.statusCode=r.status;s.setHeader('content-type','application/json');return s.end(JSON.stringify(r))}
 if(rq.url==='/h.js'){s.setHeader('content-type','text/javascript');return s.end(fs.readFileSync(here+'/.dist/h.js'))}
 s.setHeader('content-type','text/html');s.end(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><style>${css}</style><div id=root></div><script src=/h.js></script>`)});
await new Promise(r=>server.listen(0,r));const base='http://127.0.0.1:'+server.address().port;
const browser=await need('playwright').chromium.launch();let pass=0;const ok=(n,c)=>{assert.ok(c,n);console.log('PASS',n);pass++};
const open=async(v,vp={width:1200,height:900})=>{const p=await (await browser.newContext({viewport:vp})).newPage();p.errs=[];p.on('pageerror',e=>p.errs.push(e.message));await p.goto(base+'/?v='+v);return p};
const alive=async sid=>(await q('select 1 from auth.sessions where id=$1',[sid])).length===1;
const noOverflow=p=>p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1);

// ---------------------------------------------------------------- an employee with three devices
const cur=await login('EMP001',UA.chrome,'49.37.12.5'),iph=await login('EMP001',UA.iphone,'106.51.77.9'),ff=await login('EMP001',UA.firefox,'49.37.12.5');
state.who=ID.emp;state.sid=cur;
let p=await open('self');await p.getByText('Active sessions',{exact:true}).waitFor();await p.getByText('3 active session(s)').waitFor();
ok('page lists the three sessions with browser, system and masked network',await p.getByText('Chrome 126 on Windows').count()===1&&await p.getByText('Safari 17 on iOS').count()===1&&await p.getByText('Firefox 127 on Linux').count()===1&&await p.getByText('106.51.x.x').count()===1);
ok('the current session is marked "This device" and has no sign-out button',await p.getByText('This device',{exact:true}).count()===1&&await p.locator('tr',{hasText:'Chrome 126 on Windows'}).getByRole('button').count()===0);
ok('the new device is flagged, with a plain-language label',await p.getByText('New device',{exact:true}).count()>=1&&await p.getByText('New network',{exact:true}).count()>=1);
ok('no raw address or server user agent is shown',!(await p.content()).match(/10\.0\.0\.1|Deno|49\.37\.12\.5/));
ok('desktop layout does not overflow',await noOverflow(p));
if(shot)await p.screenshot({path:shot+'/sessions-self.png',fullPage:true});

// sign out the iPhone: password required, wrong password refused, correct password ends it
await p.locator('tr',{hasText:'Safari 17 on iOS'}).getByRole('button',{name:/sign out/i}).click();
await p.getByLabel('Your password').fill('not-the-password');await p.getByRole('button',{name:'Confirm'}).click();await p.getByText('Password is incorrect').waitFor();
ok('wrong password: shown in the dialog and the session is untouched',await alive(iph));
await p.getByLabel('Your password').fill(PASSWORD);await p.getByRole('button',{name:'Confirm'}).click();await p.getByText('Session ended.').waitFor();await p.getByText('2 active session(s)').waitFor();
ok('correct password: the row disappears and the session is really deleted on the server',await p.getByText('Safari 17 on iOS').count()===0&&!(await alive(iph)));
state.sid=iph;let r=await call('auth-session',token(ID.emp,{sid:iph}),{action:'me'});ok('the signed-out device\'s token is refused by the server',r.status===401);state.sid=cur;

// sign out all other sessions
await p.getByRole('button',{name:'Sign out all other sessions'}).click();await p.getByLabel('Your password').fill(PASSWORD);await p.getByRole('button',{name:'Confirm'}).click();
await p.getByText(/Other sessions signed out \(1 ended\)/).waitFor();await p.getByText('1 active session(s)').waitFor();
ok('only the current session remains, in the page and on the server',await p.getByText('1 active session(s)').count()===1&&!(await alive(ff))&&(await alive(cur))&&await p.getByRole('button',{name:'Sign out all other sessions'}).count()===0);

// history + suspicious activity
await p.getByRole('button',{name:'Session history'}).click();await p.getByText('Ended by the account owner').waitFor();
ok('history shows why sessions ended',await p.getByText('Ended by the account owner').count()>=1&&await p.getByText('Ended by "sign out other sessions"').count()===1);
await p.getByRole('button',{name:'Suspicious activity'}).click();await p.getByText('Flagged sessions',{exact:false}).first().waitFor();
ok('suspicious activity lists the flagged sign-in and its reasons',await p.getByText('New device',{exact:true}).count()>=1&&await p.getByText('Sign-in from a new device or network').count()>=1);
ok('no script errors',p.errs.length===0);await p.context().close();

// ---------------------------------------------------------------- phone
const ph=await login('EMP001',UA.iphone,'106.51.77.9');state.sid=cur;p=await open('self',{width:375,height:740});await p.getByText('2 active session(s)').waitFor();
ok('phone layout: page does not scroll sideways (the table scrolls inside its card)',await noOverflow(p));if(shot)await p.screenshot({path:shot+'/sessions-phone.png',fullPage:true});await p.context().close();

// ---------------------------------------------------------------- an Admin: all accounts, authenticator code required
const adm=await login('ADM001',UA.firefox,'203.0.113.8');state.who=ID.admin;state.sid=adm;state.totpAge=900;
p=await open('admin');await p.getByText(/active session\(s\)/).waitFor();
ok('the Admin sees every account\'s sessions',await p.getByRole('columnheader',{name:'Account'}).count()===1&&await p.getByText('EMP001').count()>=2&&await p.getByText('ADM001').count()>=1);
const cnt=async()=>(await q('select count(*)::int n from auth.sessions where user_id=$1',[ID.emp]))[0].n;const n0=await cnt();
await p.locator('tr',{hasText:'EMP001'}).first().getByRole('button',{name:/sign out/i}).click();
await p.getByLabel('6-digit code from your authenticator app').waitFor();
ok('with an old authenticator code the server demands a new one (nothing ended yet)',await cnt()===n0);
await p.getByLabel('6-digit code from your authenticator app').fill('000000');await p.getByRole('button',{name:'Confirm'}).click();await p.getByText('code was not accepted').waitFor();
ok('a wrong code is refused and nothing is ended',await cnt()===n0);
await p.getByLabel('6-digit code from your authenticator app').fill('123456');await p.getByRole('button',{name:'Confirm'}).click();await p.getByText('Session ended.').waitFor();
ok('with a valid code exactly one session is ended on the server',await cnt()===n0-1);
await p.getByRole('button',{name:'Suspicious activity'}).click();await p.getByText('Recent security events').waitFor();
ok('the Admin sees suspicious activity across accounts',await p.getByText('EMP001').count()>=1);
if(shot)await p.screenshot({path:shot+'/sessions-admin.png',fullPage:true});
ok('no script errors (admin)',p.errs.length===0);await p.context().close();

// ---------------------------------------------------------------- an employee cannot open the admin view
state.who=ID.emp;state.sid=cur;state.totpAge=null;p=await open('admin');await p.getByText('You do not have permission').waitFor();
ok('a non-admin gets a permission error, not data',await p.getByText('ADM001').count()===0);await p.context().close();
await browser.close();server.close();console.log(`\nALL ${pass} SESSION UI CHECKS PASSED`);process.exit(0);
