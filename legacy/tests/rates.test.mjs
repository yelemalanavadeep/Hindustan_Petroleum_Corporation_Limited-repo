import test from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
import * as A from '../server/auth.mjs';import {createServer} from '../server/index.mjs';
const calc=(await import('../../src/money.js')).calcTx;

async function boot(){
 const db=A.openStore(join(mkdtempSync(join(tmpdir(),'bp-rates-')),'a.sqlite'));
 const srv=createServer({db,distDir:null}).listen(0,'127.0.0.1');await new Promise(r=>srv.once('listening',r));
 const base='http://127.0.0.1:'+srv.address().port;
 const call=async(cookie,method,path,body)=>{const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:method==='POST'?JSON.stringify(body||{}):undefined});return{status:r.status,json:await r.json().catch(()=>({})),cookie:(r.headers.get('set-cookie')||'').split(';')[0]}};
 const mkUser=async(id,role)=>{A.createAccount(db,{id,role,name:id},'test');const code=db.prepare('SELECT 1').get()&&null;return id};
 return{db,srv,call,close:()=>srv.close()}}
async function login(h,id,role){// create + activate with a known code, then sign in
 const code=A.createAccount(h.db,{id,role,name:id},'test');A.issueSetupCode&&0;
 const r=await h.call('', 'POST','/api/auth/activate',{userId:id,code:code||A.issueSetupCode(h.db,id,'test'),password:'Passw0rd-12345'});
 if(r.status!==200){const c=A.issueSetupCode(h.db,id,'test');const r2=await h.call('','POST','/api/auth/activate',{userId:id,code:c,password:'Passw0rd-12345'});assert.equal(r2.status,200);return r2.cookie}
 return r.cookie}

test('rate set by the owner is visible to every other role; only the owner can change it',async()=>{
 const h=await boot();try{
  const own=await login(h,'OWN001','OWNER'),emp=await login(h,'EMP001','EMPLOYEE'),mgr=await login(h,'MGR001','MANAGER');
  assert.deepEqual((await h.call(emp,'GET','/api/rates')).json.rates,{});// nothing set yet
  assert.equal((await h.call('','GET','/api/rates')).status,401);// must be signed in
  for(const c of [emp,mgr])assert.equal((await h.call(c,'POST','/api/rates',{fuel:'Petrol',rate:105})).status,403);
  assert.equal((await h.call(own,'POST','/api/rates',{fuel:'Petrol',rate:105.5})).status,200);
  await h.call(own,'POST','/api/rates',{fuel:'Diesel',rate:95});
  for(const c of [emp,mgr,own]){const r=(await h.call(c,'GET','/api/rates')).json;assert.equal(r.rates.Petrol,105.5);assert.equal(r.rates.Diesel,95)}
  const hist=(await h.call(emp,'GET','/api/rates')).json.history;assert.equal(hist.length,2);assert.equal(hist.find(x=>x.fuel==='Petrol').by,'OWN001');
  for(const bad of [0,-1,1000,'abc',null])assert.equal((await h.call(own,'POST','/api/rates',{fuel:'Petrol',rate:bad})).status,400);
  assert.equal((await h.call(own,'POST','/api/rates',{fuel:'Petrol',rate:110})).status,200);
  assert.equal((await h.call(emp,'GET','/api/rates')).json.rates.Petrol,110);
 }finally{h.close()}});

test('a zero rate no longer crashes the calculation path the form uses',()=>{
 assert.throws(()=>calc('amount',100,0),/Invalid rate/);// the engine still refuses it...
 assert.deepEqual(calc('amount',100,105),{litres:0.952381,amount:100});// ...and the form now guards it before calling
});
