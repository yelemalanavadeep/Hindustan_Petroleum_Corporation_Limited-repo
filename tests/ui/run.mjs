// Browser test of the Website Control Center + public runtime against an in-memory copy of the site-content backend rules.
// Needs: esbuild + playwright (+chromium) and react/react-dom resolvable (npm install, or ESBUILD_DIR / REACT_DIR / PLAYWRIGHT_DIR env vars).
import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import {execFileSync} from 'node:child_process';
const here=import.meta.dirname;execFileSync('node',[here+'/build.mjs'],{stdio:'inherit'});
const req=createRequire(path.resolve(process.env.PLAYWRIGHT_DIR||'/opt/npm-global/lib/node_modules')+'/x.js');const {chromium}=req('playwright');
// ---- mock backend: same rules as supabase/migrations 0016-0018 (validation, optimistic version, append-only history, snapshot-before-restore)
const idre=/^[a-z0-9_-]{1,40}$/,target=t=>typeof t==='string'&&(/^#\/[A-Za-z0-9/_-]{0,100}$/.test(t)||/^\/[A-Za-z0-9/_.-]{0,100}$/.test(t)||/^https:\/\/[^\s<>"']{1,300}$/.test(t));
const bad=m=>Object.assign(new Error(m),{status:400,code:'VALIDATION'});
function validate(p){
 if(!p||typeof p!=='object'||Array.isArray(p))throw bad('Invalid website configuration.');
 if(JSON.stringify(p).length>262144)throw bad('too large');
 for(const k of Object.keys(p))if(!['content','pages','nav','buttons','sections','hiddenCards'].includes(k))throw bad('Unknown part: '+k);
 const c=p.content||{};if(Object.keys(c).length>300)throw bad('Too many content entries.');
 for(const [k,v] of Object.entries(c))if(!/^[a-z0-9_.-]{1,60}$/.test(k)||typeof v!=='string'||v.length>2000)throw bad('Invalid content '+k);
 const slugs=new Set();for(const v of p.pages||[]){if(!/^[a-z0-9-]{1,40}$/.test(v.slug||'')||slugs.has(v.slug))throw bad('page slug');slugs.add(v.slug);if(!(v.title||'').trim()||v.title.length>120||typeof v.visible!=='boolean')throw bad('page '+v.slug)}
 const gi=new Set(),ii=new Set();for(const g of p.nav||[]){if(!idre.test(g.id||'')||gi.has(g.id))throw bad('group id');gi.add(g.id);if(!(g.label||'').trim()||g.label.length>60||typeof g.visible!=='boolean')throw bad('group');
  for(const i of g.items||[]){if(!idre.test(i.id||'')||ii.has(i.id))throw bad('item id '+i.id);ii.add(i.id);if(!(i.label||'').trim()||i.label.length>60||typeof i.visible!=='boolean'||!target(i.target))throw bad('item '+i.id);
   if(i.hide!==undefined&&typeof i.hide!=='boolean')throw bad('hide');if(i.roles&&!(Array.isArray(i.roles)&&i.roles.every(r=>['OWNER','MANAGER','ACCOUNTANT','EMPLOYEE'].includes(r))))throw bad('roles')}}
 const bi=new Set();for(const b of p.buttons||[]){if(!idre.test(b.id||'')||bi.has(b.id))throw bad('button id '+b.id);bi.add(b.id);if(!(b.label||'').trim()||b.label.length>60||typeof b.visible!=='boolean'||!target(b.target)||!/^-?\d{1,4}$/.test(String(b.order??0)))throw bad('button '+b.id)}
 const si=new Set();for(const s of p.sections||[]){if(!idre.test(s.id||'')||si.has(s.id)||!/^[a-z0-9-]{1,40}$/.test(s.page||'')||!/^[a-z0-9_-]{1,30}$/.test(s.kind||'')||typeof s.visible!=='boolean'||!/^-?\d{1,6}$/.test(String(s.sort)))throw bad('section '+s.id);si.add(s.id);if((s.title||'').length>120||(s.body||'').length>2000)throw bad('section text')}
 if(!Array.isArray(p.hiddenCards||[])||(p.hiddenCards||[]).length>200)throw bad('hidden cards')}
const pub=d=>({hiddenCards:d.hiddenCards||[],content:d.content||{},pages:(d.pages||[]).filter(x=>x.visible),nav:(d.nav||[]).filter(g=>g.visible).map(g=>({...g,items:(g.items||[]).filter(i=>i.visible)})),buttons:(d.buttons||[]).filter(b=>b.visible),sections:(d.sections||[]).filter(s=>s.visible)});
const J=o=>JSON.parse(JSON.stringify(o));
function backend(){const S={draft:{content:{'brand.name':'BHARATH PETROLEUM'},pages:[],nav:[],buttons:[],sections:[]},ver:1,versions:[],published:null,audit:[],admin:true};
 const add=(kind,doc,note,extra={})=>{const v={id:S.versions.length+1,kind,doc:J(doc),note:note||null,createdAt:new Date().toISOString(),createdBy:'ADMIN001',draftVersion:S.ver,...extra};S.versions.push(v);return v};
 const v0=add('INITIAL',S.draft,'Initial content');S.published={versionId:v0.id,doc:pub(S.draft),at:new Date().toISOString()};
 const stale=()=>Object.assign(new Error('The draft was changed in another session. Reload it and try again.'),{status:409,code:'STALE'});
 const act={
  get:()=>({draft:J(S.draft),draftVersion:S.ver,draftUpdatedAt:new Date().toISOString(),publishedVersionId:S.published.versionId,publishedAt:S.published.at,canPublish:true}),
  save:b=>{validate(b.doc);if(S.ver!==b.baseVersion)throw stale();S.draft=J(b.doc);S.ver++;S.audit.push('draft saved');return {draftVersion:S.ver}},
  backup:b=>({versionId:add('BACKUP',S.draft,b.note).id}),
  versions:()=>({versions:S.versions.map(v=>({id:v.id,kind:v.kind,note:v.note,createdAt:v.createdAt,createdBy:v.createdBy,live:v.id===S.published.versionId})).reverse()}),
  version:b=>{const v=S.versions.find(x=>x.id===b.id);if(!v)throw bad('Version not found.');return J(v)},
  publish:b=>{if(b.baseVersion!=null&&b.baseVersion!==S.ver)throw stale();validate(S.draft);const v=add('PUBLISH',S.draft,b.note);S.published={versionId:v.id,doc:pub(S.draft),at:new Date().toISOString()};S.audit.push('published');return {versionId:v.id}},
  restore:b=>{const src=S.versions.find(x=>x.id===b.id);if(!src)throw bad('Version not found.');validate(src.doc);if(b.baseVersion!=null&&b.baseVersion!==S.ver)throw stale();const pre=add('PRE_RESTORE',S.draft,'Automatic snapshot before restoring version '+b.id);S.draft=J(src.doc);S.ver++;add('RESTORE',S.draft,'Restored version '+b.id,{sourceVersion:b.id});return {draftVersion:S.ver,snapshotId:pre.id}},
  import:b=>{validate(b.doc);if(b.baseVersion!=null&&b.baseVersion!==S.ver)throw stale();const pre=add('PRE_RESTORE',S.draft,'Automatic snapshot before import');S.draft=J(b.doc);S.ver++;add('IMPORT',S.draft,'Imported from backup file');return {draftVersion:S.ver,snapshotId:pre.id}}};
 return {S,act}}
const html=`<!doctype html><meta charset=utf8><link rel=stylesheet href=/s.css><div id=root></div><script src=/harness.js></script>`;
const css=fs.readFileSync(here+'/../../src/styles.css','utf8');
let be,server,base,browser;
test.before(async()=>{be=backend();
 server=http.createServer(async(rq,rs)=>{const u=new URL(rq.url,'http://x');
  if(u.pathname==='/harness.js'){rs.setHeader('content-type','text/javascript');return rs.end(fs.readFileSync(here+'/.dist/harness.js'))}
  if(u.pathname==='/s.css'){rs.setHeader('content-type','text/css');return rs.end(css)}
  if(u.pathname==='/__published'){rs.setHeader('content-type','application/json');return rs.end(JSON.stringify({doc:be.S.published.doc}))}
  if(u.pathname.startsWith('/__fn/site-content')){let b='';for await(const c of rq)b+=c;rs.setHeader('content-type','application/json');
   try{if(!be.S.admin){rs.statusCode=403;return rs.end(JSON.stringify({error:'You do not have permission to do this.',code:'FORBIDDEN'}))}const body=JSON.parse(b);rs.end(JSON.stringify(be.act[body.action](body)))}catch(e){rs.statusCode=e.status||500;rs.end(JSON.stringify({error:e.message,code:e.code}))}return}
  rs.setHeader('content-type','text/html');rs.end(html)});
 await new Promise(r=>server.listen(0,r));base='http://127.0.0.1:'+server.address().port;browser=await chromium.launch();});
test.after(async()=>{await browser.close();server.close()});
const open=async(q,ctx)=>{const page=await (ctx||await browser.newContext({viewport:{width:1100,height:900}})).newPage();const errs=[];page.on('pageerror',e=>errs.push(e.message));page.on('console',m=>m.type()==='error'&&errs.push(m.text()));await page.goto(base+'/?'+q);page.errs=errs;return page};
const btn=(p,t)=>p.getByRole('button',{name:t,exact:true});

test('1 Control Center loads draft; Content edit enables Save immediately (no blur needed), saves, publishes',async()=>{
 const p=await open('mode=admin');await p.getByText('Website overview').waitFor();
 assert.ok(await btn(p,'Save draft').isDisabled());assert.ok(await btn(p,'Publish').isDisabled());
 await btn(p,'Content').first().click();
 await p.getByRole('textbox',{name:''}).first().waitFor?.();
 const lab=p.locator('label',{hasText:/^Today$/}).first();const field=lab.locator('xpath=following-sibling::input[1]');
 await p.locator('select').first().selectOption({index:0});
 // search for a known label across all wording
 await p.getByPlaceholder('Search all wording, then press Enter').fill('Business analytics');await p.keyboard.press('Enter');
 const f=p.locator('label',{hasText:/^Business analytics$/}).locator('xpath=following-sibling::input[1]').first();
 await f.fill('Sales Insights');            // typing only; NO blur
 await btn(p,'Save draft').click();         // first click must work
 await p.getByText('Draft saved.').waitFor();
 assert.equal(be.S.ver,2);assert.ok(Object.values(be.S.draft.content).some(v=>v.includes('Sales Insights')));
 assert.ok(await btn(p,'Publish').isEnabled());p.once('dialog',d=>d.accept());await btn(p,'Publish').click();await p.getByText(/^Published\./).waitFor();
 assert.ok(Object.values(be.S.published.doc.content).some(v=>v.includes('Sales Insights')));assert.deepEqual(p.errs,[]);await p.context().close()});

test('2 Cancel discards unsaved edits',async()=>{
 const p=await open('mode=admin');await p.getByText('Website overview').waitFor();await btn(p,'Content').first().click();
 await p.getByPlaceholder('Search all wording, then press Enter').fill('Daily');await p.keyboard.press('Enter');
 const f=p.locator('input[maxlength="900"]').first();const before=await f.inputValue();await f.fill(before+' X');
 assert.ok(await btn(p,'Save draft').isEnabled());await btn(p,'Cancel').click();await p.getByText('Unsaved edits discarded.').waitFor();
 assert.ok(await btn(p,'Save draft').isDisabled());assert.equal(be.S.ver,2);await p.context().close()});

test('3 Page manager: intro + added section saved and published; Navigation + Button managers produce valid docs',async()=>{
 const p=await open('mode=admin');await p.getByText('Website overview').waitFor();
 await btn(p,'Pages').first().click();await p.locator('label',{hasText:'Intro heading'}).locator('xpath=following-sibling::input[1]').fill('Welcome team');await btn(p,'Add section').click();
 await p.getByLabel('Title').first().fill('Notice');await p.getByLabel('Text').first().fill('Pumps close at 11pm');
 await btn(p,'Navigation').first().click();const lab=p.getByLabel('Label').first();await lab.fill('Home');
 await p.getByRole('button',{name:'Hide'}).nth(2).click();                      // hide one menu item
 await btn(p,'Buttons').first().click();await p.getByPlaceholder('Exact button text, then press Enter to add').fill('Export');await p.keyboard.press('Enter');
 await p.getByLabel('Label').first().fill('Download');await p.getByLabel('Order').first().fill('99999');   // clamps to 9999
 await btn(p,'Save draft').click();await p.getByText('Draft saved.').waitFor();
 const d=be.S.draft;assert.equal(d.pages[0].heading,'Welcome team');assert.equal(d.sections[0].title,'Notice');assert.equal(d.nav[0].items[0].label,'Home');
 assert.ok(d.nav[0].items.some(i=>i.hide===true));assert.equal(d.buttons[0].label,'Download');assert.equal(d.buttons[0].order,9999);
 p.once('dialog',x=>x.accept());await btn(p,'Publish').click();await p.getByText(/^Published\./).waitFor();assert.deepEqual(p.errs,[]);await p.context().close()});

test('4 Published changes apply on another device/browser (separate context) and originals are preserved',async()=>{
 const p=await open('mode=site');await p.locator('main h2').waitFor();
 assert.match(await p.locator('main').innerText(),/Welcome team/);assert.match(await p.locator('main').innerText(),/Pumps close at 11pm/);
 assert.ok(await p.locator('button',{hasText:'Download'}).count()===1);assert.equal(await p.locator('button',{hasText:'Export'}).count(),0);
 // table cell data is never rewritten, even if its text matches a label
 assert.equal(await p.locator('td').innerText(),'Fuel Rates');
 await p.locator('#save').click();await p.locator('#save').click();assert.equal(await p.locator('#count').innerText(),'2');   // original handlers intact
 await p.locator('#export,button:has-text("Download")').first().click();assert.equal(await p.locator('#count').innerText(),'102');
 const nav=JSON.parse(await p.locator('#nav').innerText());assert.equal(nav[0][0],'Home');assert.ok(nav.some(x=>x[0]==='Change Password'));assert.deepEqual(p.errs,[]);await p.context().close()});

test('5 Button disable blocks clicks; Logout can never be hidden/disabled; no rename loop for swapped labels',async()=>{
 be.S.draft.buttons=[{id:'b1',match:'Save',label:'Save',target:'#/',visible:true,off:true},{id:'b2',match:'Logout',label:'Exit',target:'#/',visible:true,hide:true,off:true}];
 be.S.draft.content={'t.aa':JSON.stringify(['Total','Grand']),'t.bb':JSON.stringify(['Grand','Total'])};be.S.ver++;
 be.act.publish({baseVersion:be.S.ver});
 const p=await open('mode=site');await p.locator('main h2').waitFor();await p.locator('#save').click({force:true});assert.equal(await p.locator('#count').innerText(),'0');
 const lo=p.locator('#logout');assert.equal(await lo.innerText(),'Exit');assert.ok(await lo.isVisible());assert.equal(await lo.getAttribute('aria-disabled'),null);
 await p.waitForTimeout(400);const t1=await p.locator('table').locator('xpath=preceding-sibling::p').innerText();await p.waitForTimeout(400);assert.equal(await p.locator('table').locator('xpath=preceding-sibling::p').innerText(),t1);   // stable, not flipping
 assert.deepEqual(p.errs,[]);await p.context().close()});

test('6 Admin keeps its own menu entries even when roles are restricted for staff',async()=>{
 be.S.draft.nav=[{id:'g0',label:'Menu',sort:0,visible:true,items:[{id:'rates',label:'Fuel Rates',target:'#/rates',sort:0,visible:true,roles:['OWNER']}]}];be.S.ver++;be.act.publish({baseVersion:be.S.ver});
 const emp=await open('mode=site&role=EMPLOYEE');await emp.locator('#nav').waitFor();assert.ok(!JSON.parse(await emp.locator('#nav').innerText()).some(x=>x[0]==='Fuel Rates'));
 const adm=await open('mode=site&role=ADMIN');await adm.locator('#nav').waitFor();assert.ok(JSON.parse(await adm.locator('#nav').innerText()).some(x=>x[0]==='Fuel Rates'));
 const own=await open('mode=site&role=OWNER');await own.locator('#nav').waitFor();assert.ok(JSON.parse(await own.locator('#nav').innerText()).some(x=>x[0]==='Fuel Rates'));
 for(const x of [emp,adm,own])await x.context().close()});

test('7 History lists versions; Restore snapshots first and lands in the draft only; Backup + Import work',async()=>{
 be.S.draft={content:{'brand.name':'BHARATH PETROLEUM'},pages:[],nav:[],buttons:[],sections:[]};be.S.ver++;
 const p=await open('mode=admin');await p.getByText('Website overview').waitFor();await btn(p,'History').first().click();
 await p.getByText(/#1 INITIAL/).waitFor();await p.getByPlaceholder('Backup note').fill('before restore');await btn(p,'Back up saved draft').click();await p.getByText('Backup created.').waitFor();
 assert.ok(be.S.versions.some(v=>v.kind==='BACKUP'&&v.note==='before restore'));
 const livePublished=be.S.published.versionId,pubDoc=JSON.stringify(be.S.published.doc);
 p.once('dialog',d=>d.accept());await p.locator('.row',{hasText:/#1 INITIAL/}).getByRole('button',{name:'Restore'}).click();await p.getByText(/^Restored to draft/).waitFor();
 assert.ok(be.S.versions.some(v=>v.kind==='PRE_RESTORE'));assert.ok(be.S.versions.some(v=>v.kind==='RESTORE'));
 assert.equal(be.S.published.versionId,livePublished);assert.equal(JSON.stringify(be.S.published.doc),pubDoc);   // nothing live until publish
 // import a backup file; an invalid link is refused by the server rules
 const good=path.join(here,'.dist','good.json');fs.writeFileSync(good,JSON.stringify({content:{'brand.name':'IMPORTED'},pages:[],nav:[],buttons:[],sections:[]}));
 p.once('dialog',d=>d.accept());await p.locator('input[type=file]').setInputFiles(good);await p.getByText(/^Restored to draft/).waitFor();assert.equal(be.S.draft.content['brand.name'],'IMPORTED');
 const evil=path.join(here,'.dist','evil.json');fs.writeFileSync(evil,JSON.stringify({buttons:[{id:'x',label:'Go',visible:true,target:'javascript:alert(1)'}]}));
 p.once('dialog',d=>d.accept());await p.locator('input[type=file]').setInputFiles(evil);await p.locator('.err').waitFor();assert.equal(be.S.draft.content['brand.name'],'IMPORTED');
 assert.deepEqual(p.errs.filter(e=>!/400|Failed to load resource/.test(e)),[]);await p.context().close()});

test('8 Stale draft (second device) is rejected with a clear message; non-admin gets nothing',async()=>{
 const p=await open('mode=admin');await p.getByText('Website overview').waitFor();await btn(p,'Content').first().click();
 await p.getByPlaceholder('Search all wording, then press Enter').fill('Transactions');await p.keyboard.press('Enter');
 await p.locator('input[maxlength="900"]').first().fill('Txns');be.S.ver++;                         // another session saved meanwhile
 await btn(p,'Save draft').click();await p.getByText(/changed in another session/).waitFor();await p.context().close();
 be.S.admin=false;const q=await open('mode=admin');await q.getByText(/do not have permission/).waitFor();assert.equal(await q.getByText('Website overview').count(),0);be.S.admin=true;await q.context().close()});

test('9 Phone width: Control Center has no horizontal overflow',async()=>{
 const ctx=await browser.newContext({viewport:{width:390,height:800}});const p=await open('mode=admin',ctx);await p.getByText('Website overview').waitFor();
 for(const t of ['Content','Navigation','Pages','Buttons','History']){await btn(p,t).first().click();assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),t+' overflows')}await ctx.close()});
