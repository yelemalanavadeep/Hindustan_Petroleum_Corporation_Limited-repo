#!/usr/bin/env node
// Secure provisioning / admin CLI for the Supabase backend. Run ONLY on your own computer.
//   SUPABASE_URL=https://xxxx.supabase.co SUPABASE_SERVICE_ROLE_KEY=... node scripts/supabase-admin.mjs <command>
//   provision-initial            create OWN001, MGR001, ACC001, EMP001-EMP004 (skips any that exist)
//   add-employee "Full Name"     create the next free EMP### (EMP005, EMP006, ... no limit)
//   add-staff ID ROLE "Name"     create a MANAGER/ACCOUNTANT with a chosen User ID
//   reset-password ID            new temporary password, change forced, all sessions ended, old password dead
// Options: --dry-run (change nothing)
// Temporary passwords are random, 14 characters, printed ONCE to this terminal, never written to a file or log, never put in SQL.
// The service-role key is read from the environment only. It must never be in frontend code, a VITE_ variable, a SQL file or git.
import {randomInt,randomUUID} from 'node:crypto';
const URL_=(process.env.SUPABASE_URL||'').replace(/\/$/,''),KEY=process.env.SUPABASE_SERVICE_ROLE_KEY||'',DRY=process.argv.includes('--dry-run');
const args=process.argv.slice(2).filter(a=>a!=='--dry-run'),[cmd,...rest]=args;
const INITIAL=[['OWN001','OWNER','PRATHAP YELIMELA'],['MGR001','MANAGER','Manager'],['ACC001','ACCOUNTANT','Accountant'],['EMP001','EMPLOYEE','Employee 1'],['EMP002','EMPLOYEE','Employee 2'],['EMP003','EMPLOYEE','Employee 3'],['EMP004','EMPLOYEE','Employee 4']];
const SETS=['ABCDEFGHJKLMNPQRSTUVWXYZ','abcdefghijkmnopqrstuvwxyz','23456789'];
const gen=()=>{const all=SETS.join('');const p=SETS.map(s=>s[randomInt(s.length)]);while(p.length<14)p.push(all[randomInt(all.length)]);for(let i=p.length-1;i>0;i--){const j=randomInt(i+1);[p[i],p[j]]=[p[j],p[i]]}return p.join('')};
const alias=()=>randomUUID().replace(/-/g,'')+'@login.bharath-petroleum.invalid';// unguessable, never changes when the User ID changes
if(!cmd){console.error('Usage: provision-initial | add-employee "Name" | add-staff ID ROLE "Name" | reset-password ID  [--dry-run]');process.exit(2)}
if(!URL_||!KEY){console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment first.');process.exit(1)}
if(!/^https:\/\//.test(URL_)&&!/^http:\/\/(localhost|127\.0\.0\.1)/.test(URL_)){console.error('SUPABASE_URL must be https.');process.exit(1)}
const H={apikey:KEY,Authorization:'Bearer '+KEY,'Content-Type':'application/json'};
const call=async(method,path,body)=>{const r=await fetch(URL_+path,{method,headers:H,body:body?JSON.stringify(body):undefined});let j=null;try{j=await r.json()}catch{}return{ok:r.ok,status:r.status,j}};
const rpc=(fn,body)=>call('POST','/rest/v1/rpc/'+fn,body);
const msg=r=>(r.j&&(r.j.message||r.j.msg||r.j.error_description))||('HTTP '+r.status);
async function create(code,role,name){// returns {code,pw} or throws
 const pw=gen(),al=alias();
 if(DRY){console.log('[dry-run] would create',code||'(next EMP###)',role);return null}
 const u=await call('POST','/auth/v1/admin/users',{email:al,password:pw,email_confirm:true,app_metadata:{role}});
 if(!u.ok)throw new Error('auth user not created: '+msg(u));
 const p=await rpc('bp_provision_profile',{p_auth_id:u.j.id,p_code:code||null,p_name:name,p_role:role,p_alias:al});
 if(!p.ok){await call('DELETE','/auth/v1/admin/users/'+u.j.id);throw new Error('profile not created (auth user rolled back): '+msg(p))}
 return{code:p.j,pw}}
const out=[];let failed=false;
const run=async(code,role,name)=>{try{const r=await create(code,role,name);if(r)out.push([r.code,role,r.pw])}catch(e){console.error((code||'new account')+': '+e.message);failed=true}};
if(cmd==='provision-initial'){for(const [c,r,n] of INITIAL)await run(c,r,n)}
else if(cmd==='add-employee'&&rest[0])await run(null,'EMPLOYEE',rest[0]);
else if(cmd==='add-staff'&&rest.length>=3){if(!['MANAGER','ACCOUNTANT'].includes(rest[1])){console.error('ROLE must be MANAGER or ACCOUNTANT.');process.exit(2)}await run(rest[0],rest[1],rest[2])}
else if(cmd==='reset-password'&&rest[0]){
 const f=await rpc('bp_find_profile',{p_code:rest[0]});if(!f.ok||!f.j){console.error('No such User ID.');process.exit(1)}
 const pw=gen();if(DRY){console.log('[dry-run] would reset',rest[0]);process.exit(0)}
 const m=await rpc('bp_mark_password_reset',{p_profile:f.j});if(!m.ok){console.error('Not reset: '+msg(m));process.exit(1)}// refuses REMOVED accounts; ends all sessions; forces change
 const u=await call('PUT','/auth/v1/admin/users/'+f.j,{password:pw,ban_duration:'none'});if(!u.ok){console.error('Password not changed: '+msg(u));process.exit(1)}
 out.push([rest[0],'RESET',pw])}
else{console.error('Unknown or incomplete command.');process.exit(2)}
if(out.length){console.log('\nTEMPORARY PASSWORDS - shown once. Hand each over privately. Each person MUST choose a new password at first login.\n');for(const [c,r,p] of out)console.log(c.padEnd(8),r.padEnd(11),p);console.log('')}
process.exit(failed?1:0);
