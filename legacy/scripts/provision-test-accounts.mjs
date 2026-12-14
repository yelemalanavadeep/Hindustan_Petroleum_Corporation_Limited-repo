#!/usr/bin/env node
// Creates OWN001 / MGR001 / ACC001 / EMP001 in YOUR Supabase project. Run on your own computer only.
//   SUPABASE_URL=https://xxxx.supabase.co SUPABASE_SERVICE_ROLE_KEY=... node scripts/provision-test-accounts.mjs
// Options: --dry-run   show what would happen, change nothing
// Passwords: random 20 characters, generated here, printed ONCE to this terminal, never written to a file or sent anywhere else.
// To choose your own instead, set PW_OWN001, PW_MGR001, PW_ACC001, PW_EMP001 in the environment (10+ chars, letters and digits).
// The service-role key must NEVER be placed in frontend code, .env.local with a VITE_ prefix, or committed.
import {randomInt} from 'node:crypto';
const URL_=(process.env.SUPABASE_URL||'').replace(/\/$/,''),KEY=process.env.SUPABASE_SERVICE_ROLE_KEY||'',DRY=process.argv.includes('--dry-run');
const OWNER_NAME='PRATHAP YELIMELA';
const ACCOUNTS=[{code:'OWN001',role:'OWNER',name:OWNER_NAME},{code:'MGR001',role:'MANAGER',name:'Manager'},{code:'ACC001',role:'ACCOUNTANT',name:'Accountant'},{code:'EMP001',role:'EMPLOYEE',name:'Employee'}];
// Internal login alias only (Supabase Auth requires one). Not a real mailbox; .invalid can never receive mail.
const alias=c=>c.toLowerCase()+'@login.bharath-petroleum.invalid';
const SETS=['ABCDEFGHJKLMNPQRSTUVWXYZ','abcdefghijkmnopqrstuvwxyz','23456789','!@#$%^&*-_'];
function gen(){const all=SETS.join('');let p=SETS.map(s=>s[randomInt(s.length)]);while(p.length<20)p.push(all[randomInt(all.length)]);
 for(let i=p.length-1;i>0;i--){const j=randomInt(i+1);[p[i],p[j]]=[p[j],p[i]]}return p.join('')}
const strong=p=>p.length>=10&&/[A-Za-z]/.test(p)&&/[0-9]/.test(p);
if(!URL_||!KEY){console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment first.');process.exit(1)}
if(!/^https:\/\//.test(URL_)&&!/^http:\/\/(localhost|127\.0\.0\.1)/.test(URL_)){console.error('SUPABASE_URL must be https.');process.exit(1)}
const H={apikey:KEY,Authorization:'Bearer '+KEY,'Content-Type':'application/json'};
const out=[];let failed=false;
for(const a of ACCOUNTS){
 const supplied=process.env['PW_'+a.code],pw=supplied||gen();
 if(supplied&&!strong(supplied)){console.error(a.code+': supplied password is too weak.');failed=true;continue}
 if(DRY){console.log('[dry-run] would create',a.code,a.role);continue}
 const r=await fetch(URL_+'/auth/v1/admin/users',{method:'POST',headers:H,body:JSON.stringify({email:alias(a.code),password:pw,email_confirm:true,app_metadata:{role:a.role}})});
 const j=await r.json().catch(()=>({}));
 if(!r.ok){console.error(a.code+': not created ('+r.status+') '+(j.msg||j.message||'')+(r.status===422?' - it probably exists already; reset its password in the Supabase dashboard.':''));failed=true;continue}
 const p=await fetch(URL_+'/rest/v1/profiles',{method:'POST',headers:{...H,Prefer:'return=minimal'},body:JSON.stringify({id:j.id,user_code:a.code,full_name:a.name,role:a.role,active:true,must_change_password:true})});
 if(!p.ok){console.error(a.code+': auth user created but profile insert failed ('+p.status+'). Delete the auth user and retry.');failed=true;continue}
 out.push([a.code,a.role,pw]);
}
if(out.length){console.log('\nINITIAL PASSWORDS - shown once. Store them in a password manager now. Each account must change its password at first login.\n');
 for(const [c,r,p] of out)console.log(c.padEnd(8),r.padEnd(11),p);console.log('')}
process.exit(failed?1:0);
