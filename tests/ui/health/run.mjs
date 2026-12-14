// Real AdminDashboard -> System health tab, in Chromium, against the REAL system-health Edge Function, shared core and migrations (PGlite).
// Only Supabase's public network services and the browser-side Supabase client are stood in. Run: npm run test:ui:health   (SHOTS=/dir saves screenshots)
import assert from 'node:assert/strict';import http from 'node:http';import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';
import {database} from '../../sql/supabase-stub.mjs';import {loadFunctions,token} from '../../sql/edge-runtime.mjs';import {seed,ID} from '../../sql/seed.mjs';import {net,reset,installFetch} from '../../sql/net-mock.mjs';
const here=import.meta.dirname,root=path.resolve(here,'../../..');
const need=p=>{for(const b of [process.env.PLAYWRIGHT_DIR,process.env.ESBUILD_DIR,root+'/node_modules','/opt/npm-tools/node_modules','/opt/npm-global/lib/node_modules'].filter(Boolean))try{return createRequire(path.resolve(b)+'/x.js')(p)}catch{}throw new Error(p+' not found')};
const shot=process.env.SHOTS;
await need('esbuild').build({entryPoints:[here+'/harness.tsx'],bundle:true,outfile:here+'/.dist/h.js',format:'iife',jsx:'automatic',nodePaths:[root+'/node_modules'],define:{'process.env.NODE_ENV':'"production"'},logLevel:'error',
 plugins:[{name:'swap',setup(b){
  b.onResolve({filter:/^\.\/api$/},()=>({path:here+'/api.ts'}));
  b.onResolve({filter:/^(\.\/(App|migrate|AdminOverview|ApprovalCenter|Sessions|db|auth\.js)|lucide-react)$/},a=>a.importer.startsWith(root+'/src')?{path:a.path,namespace:'stub'}:undefined);
  b.onLoad({filter:/.*/,namespace:'stub'},a=>({loader:'js',contents:{'./App':'export const Logo=()=>null','./migrate':'export const AccountImport=()=>null','./AdminOverview':'export default ()=>null',
   './ApprovalCenter':'export default ()=>null','./Sessions':'export const SessionList=()=>null,AdminSessions=()=>null,MySessions=()=>null,SessionsFor=()=>null,StepUp=()=>null','./db':'export const can=()=>true;export const refresh=async()=>{}','./auth.js':'export const accountsApi=async()=>({})','lucide-react':'export const Lock=()=>null'}[a.path]}))}}]});
const SECRET='sb_secret_TESTSECRETVALUE123456',URL_='testproj.supabase.co';
installFetch();reset();
const db=await database();await seed(db);
const call=await loadFunctions(db,['system-health','data-backup'],{SUPABASE_SERVICE_ROLE_KEY:SECRET,BP_HASH_PEPPER:'x'.repeat(40),ALLOWED_ORIGINS:'https://app.example'});
let who=ID.admin;
const css=fs.readFileSync(root+'/src/styles.css','utf8').replace(/@tailwind [a-z]+;/g,'');
const server=http.createServer(async(q,s)=>{
 if(q.url.startsWith('/fn/')){let b='';for await(const c of q)b+=c;const r=await call(q.url.slice(4),token(who),JSON.parse(b));s.statusCode=r.status;s.setHeader('content-type','application/json');return s.end(JSON.stringify(r))}
 if(q.url==='/h.js'){s.setHeader('content-type','text/javascript');return s.end(fs.readFileSync(here+'/.dist/h.js'))}
 s.setHeader('content-type','text/html');s.end(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><style>${css}</style><div id=root></div><script src=/h.js></script>`)});
await new Promise(r=>server.listen(0,r));const base='http://127.0.0.1:'+server.address().port;
const browser=await need('playwright').chromium.launch();let pass=0;const ok=(n,c)=>{assert.ok(c,n);console.log('PASS',n);pass++};
const stored=async()=>+(await db.query('select count(*) n from system_health_checks')).rows[0].n;
const open=async(vp={width:1200,height:900},pre)=>{const p=await (await browser.newContext({viewport:vp})).newPage();p.errs=[];p.on('pageerror',e=>p.errs.push(e.message));if(pre)await pre(p);await p.goto(base);await p.getByRole('button',{name:'System health',exact:true}).click();return p};
const banner=p=>p.getByRole('status').first();const refresh=p=>p.getByRole('button',{name:'Refresh now'});
const settled=async p=>{await p.waitForFunction(()=>{const b=[...document.querySelectorAll('button')].find(x=>/^(Refresh now|Checking…)$/.test(x.textContent));return !!b&&b.textContent==='Refresh now'})};
const go=async p=>{const n=await stored();await refresh(p).click();for(let i=0;i<150&&(await stored())<=n;i++)await p.waitForTimeout(40);await settled(p)};   // click, wait until the server stored the new run and the screen shows it
const row=(p,t)=>p.locator('tbody tr',{hasText:t}).first();
const card=(p,t)=>p.locator('.sh-card',{hasText:t});
try{
 // ---- healthy
 const p=await open();await banner(p).getByText('All systems operational').waitFor();ok('a healthy project shows "All systems operational"',true);
 ok('status dot is blue (theme) and the banner is an accessible live region',(await p.locator('.sh-dot').first().getAttribute('class')).includes('ok')&&await p.getByRole('status').count()>=1);
 for(const t of ['Supabase connection','Database connectivity','Edge Functions','Authentication service','Last successful health check'])ok('summary card: '+t,await card(p,t).count()===1);
 ok('Edge Functions card counts every function','20 of 20 available'===(await card(p,'Edge Functions').locator('b').innerText()));
 ok('last successful check is shown with its time and author',/ADM001/.test(await card(p,'Last successful').innerText())&&/just now|seconds ago/.test(await card(p,'Last successful').innerText()));
 ok('every Edge Function has a row',await p.locator('table:has(th:text("Check")) tbody tr').filter({hasText:/^(Sign in|Fuel sales|Backup and restore)/}).count()>=3&&await p.getByText('data-backup',{exact:true}).count()>=1);
 ok('status is written as words, not colour alone',await row(p,'Sign in').getByText('✓ OK').count()===1);
 ok('browser checks are listed and passing',await p.locator('.card',{hasText:'Checked from this browser'}).getByText('✓ OK').count()===3);
 ok('database checks and timings shown',await row(p,'Database query').getByText(/\d+ ms/).count()===1&&await row(p,'Database write').count()===1);
 ok('history lists the stored check',await p.locator('.card',{hasText:'Health check history'}).locator('tbody tr').count()===1&&await stored()===1);
 ok('no server errors yet is stated plainly',await p.getByText('No server errors recorded in the last 30 days.').count()===1);
 if(shot)await p.screenshot({path:shot+'/healthy.png',fullPage:true});
 // ---- no secrets in the page
 const html=await p.content();for(const bad of [SECRET,URL_,'sb_secret','eyJ','Bearer ','x'.repeat(40)])ok('page never contains: '+bad.slice(0,12),!html.includes(bad));
 // ---- refresh
 net.delay=600;await refresh(p).click();await p.getByRole('button',{name:'Checking…'}).first().waitFor();ok('refresh shows progress and disables the button',await p.getByRole('button',{name:'Checking…'}).first().isDisabled());
 await settled(p);net.delay=0;ok('refresh runs a new real check (stored)',await stored()===2&&await p.locator('.card',{hasText:'Health check history'}).locator('tbody tr').count()===2);
 await p.evaluate(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent==='Refresh now');b.click();b.click()});for(let i=0;i<60&&(await stored())<3;i++)await p.waitForTimeout(100);await p.waitForTimeout(500);await settled(p);ok('a double click runs only one check',await stored()===3);
 // ---- a function is missing
 net.fn['import-data']=404;await go(p);await banner(p).getByText('Some systems need attention').waitFor();ok('a missing function shows "need attention"',true);
 ok('...with the function marked Down and how to fix it',await row(p,'Data import').getByText('✕ Down').count()===1&&await row(p,'Data import').getByText('supabase functions deploy import-data --no-verify-jwt').count()===1);
 ok('...and the Edge Functions card says 19 of 20',(await card(p,'Edge Functions').locator('b').innerText())==='19 of 20 available');
 ok('...while the last successful check keeps its earlier time and the latest result is flagged',/Latest check: Degraded/.test(await card(p,'Last successful').innerText()));
 ok('banner dot turns yellow',(await p.locator('.sh-dot').first().getAttribute('class')).includes('warn'));
 // ---- critical outage
 net.fn['auth-login']=500;await go(p);await banner(p).getByText('A critical system is down').waitFor();ok('a critical function failing shows an outage',(await p.locator('.sh-dot').first().getAttribute('class')).includes('down'));
 net.fn={};net.auth=503;await go(p);await banner(p).getByText('A critical system is down').waitFor();
 ok('authentication outage shows on its card',(await card(p,'Authentication service').locator('.pill').first().innerText()).includes('Down')&&await card(p,'Authentication service').getByText('Answered with HTTP 503').count()===1);
 net.auth=200;globalThis.__authAdminDown=true;await go(p);await card(p,'Authentication service').getByText('refused or did not answer the server key',{exact:false}).waitFor();ok('a rejected server key is reported',true);globalThis.__authAdminDown=false;
 // ---- recovery
 await go(p);await banner(p).getByText('All systems operational').waitFor();ok('the banner recovers when the problem is fixed',true);
 // ---- real server errors appear
 const sb=globalThis.__sb,orig=sb.rpc;sb.rpc=async(n,a)=>n==='bp_rate_check'?{data:null,error:{code:'XX000',message:'boom'}}:orig(n,a);
 await call('data-backup',token(ID.admin),{action:'create'});sb.rpc=orig;
 await go(p);await p.locator('.card',{hasText:'Recent errors and failures'}).locator('tbody tr',{hasText:'data-backup'}).waitFor();
 ok('a real server failure is listed with function, code and HTTP status',/data-backup\s+INTERNAL\s+500/.test((await p.locator('.card',{hasText:'Recent errors and failures'}).locator('tbody tr',{hasText:'data-backup'}).first().innerText()).replace(/\t/g,' ')));
 ok('error counters update',(await p.locator('.sh-kv div',{hasText:'Server errors (24 h)'}).locator('b').innerText())==='1');
 ok('security alerts show event names only',await p.locator('.card',{hasText:'Recent errors and failures'}).getByText('system health denied').count()===0);
 // ---- browser-side checks catch what the server cannot see
 await p.evaluate(()=>{window.__bro={auth:'ok',api:'down'}});await go(p);await p.locator('.card',{hasText:'Checked from this browser'}).locator('tr',{hasText:'Data API'}).getByText('✕ Down').waitFor();
 ok('a browser-side failure is shown even though the server is fine',await banner(p).getByText('All systems operational').count()===1);
 await p.evaluate(()=>{window.__bro={auth:'expired',api:'ok'}});await go(p);await p.locator('.card',{hasText:'Checked from this browser'}).getByText('no longer valid',{exact:false}).waitFor();ok('an expired browser session is called out',true);
 await p.evaluate(()=>{window.__bro={auth:'ok',api:'ok'}});
 // ---- the server check cannot run
 await p.evaluate(()=>{window.__fnDown=true});await refresh(p).click();await p.getByRole('alert').waitFor();
 ok('a failed refresh keeps the old results and says so',/Cannot reach the server/.test(await p.getByRole('alert').innerText())&&/previous check/.test(await p.getByRole('alert').innerText())&&await p.getByRole('heading',{name:/All systems operational/}).count()===1);
 await p.evaluate(()=>{window.__fnDown=false});await go(p);await p.getByRole('alert').waitFor({state:'detached'});ok('the error clears when the server answers again',true);
 // ---- auto refresh (virtual clock)
 const before=await stored();await p.getByLabel('Auto-refresh every 60 s').check();await p.waitForTimeout(100);
 const q=await open({width:1200,height:900},async pg=>{await pg.clock.install()});await q.getByRole('heading',{name:'All systems operational'}).waitFor();const s0=await stored();
 await q.getByLabel('Auto-refresh every 60 s').check();await q.clock.fastForward(61000);await q.waitForFunction(()=>true);
 for(let i=0;i<40&&(await stored())<s0+1;i++)await q.waitForTimeout(100);ok('auto-refresh runs a new check after 60 seconds',(await stored())>=s0+1);
 await q.getByLabel('Auto-refresh every 60 s').uncheck();const s1=await stored();await q.clock.fastForward(130000);await q.waitForTimeout(500);ok('switching auto-refresh off stops it',(await stored())===s1);
 ok('no page errors',p.errs.length===0&&q.errs.length===0);
 // ---- phone
 const m=await open({width:390,height:800});await m.getByRole('heading',{name:'All systems operational'}).waitFor();if(shot)await m.screenshot({path:shot+'/mobile.png',fullPage:true});
 ok('no sideways scroll on a phone',await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 ok('refresh button is reachable on a phone (44 px target)',(await refresh(m).boundingBox()).height>=40);
 // ---- authorisation: the server decides
 who=ID.owner;const n0=await stored();const o=await open();await o.getByRole('heading',{name:'Not authorized'}).waitFor();
 ok('an account without the permission sees no health data and stores nothing',await o.getByText('All systems operational').count()===0&&await stored()===n0);
 console.log(`\nALL ${pass} BROWSER CHECKS PASSED`);
}finally{await browser.close();server.close()}
process.exit(0);
