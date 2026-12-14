// Real AdminDashboard -> Backup & Recovery tab, in Chromium, against the real Edge Functions and migrations. Run: npm run test:ui:backup
import assert from 'node:assert/strict';import http from 'node:http';import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';
import {database} from '../../sql/supabase-stub.mjs';import {loadFunctions,token,PASSWORD} from '../../sql/edge-runtime.mjs';import {seed,ID} from '../../sql/seed.mjs';
import {unzip} from '../../../src/backup.js';
const here=import.meta.dirname,root=path.resolve(here,'../../..');
const need=p=>{for(const b of [process.env.PLAYWRIGHT_DIR,process.env.ESBUILD_DIR,root+'/node_modules','/opt/npm-tools/node_modules','/opt/npm-global/lib/node_modules'].filter(Boolean))try{return createRequire(path.resolve(b)+'/x.js')(p)}catch{}throw new Error(p+' not found')};
const shot=process.env.SHOTS;
await need('esbuild').build({entryPoints:[here+'/harness.tsx'],bundle:true,outfile:here+'/.dist/h.js',format:'iife',jsx:'automatic',nodePaths:[root+'/node_modules'],define:{'process.env.NODE_ENV':'"production"'},logLevel:'error',
 plugins:[{name:'swap',setup(b){
  b.onResolve({filter:/^\.\/api$/},()=>({path:here+'/api.ts'}));
  b.onResolve({filter:/^(\.\/(App|migrate|AdminOverview|ApprovalCenter|Sessions|db|auth\.js)|lucide-react)$/},a=>a.importer.startsWith(root+'/src')?{path:a.path,namespace:'stub'}:undefined);
  b.onLoad({filter:/.*/,namespace:'stub'},a=>({loader:'js',contents:{'./App':'export const Logo=()=>null','./migrate':'export const AccountImport=()=>null','./AdminOverview':'export default ()=>null',
   './ApprovalCenter':'export default ()=>null','./Sessions':'export const SessionList=()=>null,AdminSessions=()=>null,MySessions=()=>null,SessionsFor=()=>null,StepUp=()=>null','./db':'export const can=()=>true;export const refresh=async()=>{}','./auth.js':'export const accountsApi=async()=>({})','lucide-react':'export const Lock=()=>null'}[a.path]}))}}]});
const db=await database();await seed(db);const call=await loadFunctions(db,['data-backup','data-erase']);
let who=ID.admin;
const css=fs.readFileSync(root+'/src/styles.css','utf8').replace(/@tailwind [a-z]+;/g,'');
const server=http.createServer(async(q,s)=>{
 if(q.url.startsWith('/fn/')){let b='';for await(const c of q)b+=c;const r=await call(q.url.slice(4),token(who,{totpAge:q.headers['x-fresh']==='1'?0:3600}),JSON.parse(b));s.statusCode=r.status;s.setHeader('content-type','application/json');return s.end(JSON.stringify(r))}
 if(q.url==='/h.js'){s.setHeader('content-type','text/javascript');return s.end(fs.readFileSync(here+'/.dist/h.js'))}
 s.setHeader('content-type','text/html');s.end(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><style>${css}</style><div id=root></div><script src=/h.js></script>`)});
await new Promise(r=>server.listen(0,r));const base='http://127.0.0.1:'+server.address().port;
const browser=await need('playwright').chromium.launch();let pass=0;const ok=(n,c)=>{assert.ok(c,n);console.log('PASS',n);pass++};
const count=async t=>+(await db.query(`select count(*) n from ${t}`)).rows[0].n;
const open=async(vp={width:1200,height:900})=>{const p=await (await browser.newContext({viewport:vp,acceptDownloads:true})).newPage();p.errs=[];p.on('pageerror',e=>p.errs.push(e.message));await p.goto(base);await p.getByRole('button',{name:'Backup & Recovery'}).click();return p};
const btn=(p,n)=>p.getByRole('button',{name:n,exact:true});
try{
 const p=await open();await p.getByText('No backups yet').waitFor();ok('tab opens with empty history',true);
 ok('screen separates data export from full database backup',await p.getByText('This page cannot create or restore one.',{exact:false}).count()===1);
 await btn(p,'Create backup').click();await p.getByText('Backup created and verified.',{exact:false}).waitFor();ok('create backup adds a verified history row',await p.locator('tbody tr',{hasText:'Manual'}).getByText('Verified').count()===1);
 const [dl]=await Promise.all([p.waitForEvent('download'),btn(p,'Download').click()]);const file=here+'/.dist/b.zip';await dl.saveAs(file);
 const files=unzip(new Uint8Array(fs.readFileSync(file)));ok('downloaded file is a valid ZIP with data.json and CSVs',files.has('data.json')&&files.has('csv/transactions.csv'));
 await p.getByText('Download started:',{exact:false}).waitFor();ok('history shows the download time',!(await p.locator('tbody tr').first().innerText()).includes('Not yet'));
 await btn(p,'Verify').click();await p.getByText('Integrity check passed',{exact:false}).waitFor();ok('verify button works',true);
 await p.getByLabel('Backup ZIP file').setInputFiles(file);await p.getByText('is intact and matches',{exact:false}).waitFor();ok('downloaded file passes the file check',true);
 fs.writeFileSync(here+'/.dist/bad.zip','not a zip');await p.getByLabel('Backup ZIP file').setInputFiles(here+'/.dist/bad.zip');await p.locator('.err').waitFor();ok('a broken file is refused',/damaged/.test(await p.locator('.err').innerText()));
 // erase data from the same section (existing flow)
 await btn(p,'Erase data').click();await btn(p,'Create backup').click();await p.getByText('Backup checked and readable',{exact:false}).waitFor();
 await Promise.all([p.waitForEvent('download'),btn(p,'Download backup').click()]);await p.getByText('I opened the backup file').click();
 ok('erase warning explains what restore can do',await p.getByText('restores business records only',{exact:false}).count()===1);
 await p.locator('input[autocomplete=off]').last().fill('ERASE ALL DATA');await p.locator('input[autocomplete=current-password]').fill(PASSWORD);await btn(p,'Permanently erase data').click();
 await p.getByText('Success: all business records',{exact:false}).waitFor();ok('erase data works inside the new section',await count('transactions')===0);
 // restore
 await btn(p,'Backups and restore').click();const row=p.locator('tbody tr',{hasText:'Before erase'});await row.getByRole('button',{name:'Restore'}).click();
 const d=p.getByRole('dialog');await d.getByText('A trial run shows',{exact:false}).waitFor();ok('preview table shown before anything changes',await count('transactions')===0);
 const go=d.getByRole('button',{name:/^Restore \d+ records$/});ok('restore button locked until all confirmations are filled',await go.isDisabled());
 await d.locator('input[type=password]').fill(PASSWORD);await d.locator('input[inputmode=numeric]').fill('000000');await d.locator('input[autocomplete=off]').fill('RESTORE DATA');
 await go.click();await d.getByText('code was not accepted',{exact:false}).waitFor();ok('wrong authenticator code changes nothing',await count('transactions')===0);
 await d.locator('input[type=password]').fill(PASSWORD);await d.locator('input[inputmode=numeric]').fill('123456');await d.locator('input[autocomplete=off]').fill('RESTORE DATA');
 if(shot)await p.screenshot({path:shot+'/restore.png'});
 await go.click();await d.getByText('records were added back',{exact:false}).waitFor();ok('restore brings the records back',await count('transactions')===5&&await count('expenses')===1);
 await d.getByRole('button',{name:'Close'}).click();await p.locator('tbody tr',{hasText:'Data erased'}).waitFor();
 if(shot)await p.screenshot({path:shot+'/desktop.png',fullPage:true});ok('no page errors',p.errs.length===0);
 const m=await open({width:390,height:800});await m.locator('tbody tr').first().waitFor();if(shot)await m.screenshot({path:shot+'/mobile.png',fullPage:true});
 ok('no sideways scroll on a phone',await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 who=ID.admin2;const n=await open();await n.getByText('Not authorized yet').waitFor();ok('unauthorized admin sees no backups or actions',await n.getByRole('button',{name:'Create backup'}).count()===0);
 console.log(`\nALL ${pass} BROWSER CHECKS PASSED`);
}finally{await browser.close();server.close()}
