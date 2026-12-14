#!/usr/bin/env node
// Reads the ORIGINAL data/auth.sqlite (read-only) and writes accounts-export.json with identities only: User ID, name, role, status.
// Password hashes and session data are never read or written. Usage: node scripts/export-sqlite-accounts.mjs path/to/auth.sqlite [out.json]
import {DatabaseSync} from 'node:sqlite';import {writeFileSync,existsSync} from 'node:fs';
const [src,out='accounts-export.json']=process.argv.slice(2);
if(!src||!existsSync(src)){console.error('Usage: node scripts/export-sqlite-accounts.mjs <auth.sqlite> [out.json]\nThe original file was not part of the supplied ZIP; nothing is fabricated.');process.exit(1)}
const db=new DatabaseSync(src,{readOnly:true});
const rows=db.prepare("SELECT user_id,display_name,role,status FROM accounts WHERE status NOT IN ('REMOVED')").all();
const accounts=rows.map(r=>({userId:r.user_id,name:r.display_name,role:r.role,oldStatus:r.status})).filter(a=>a.role!=='ADMIN');
let rates=[];try{rates=db.prepare('SELECT fuel,prev,next,by,ts FROM rate_history ORDER BY ts').all()}catch{}
writeFileSync(out,JSON.stringify({exportedAt:new Date().toISOString(),count:accounts.length,accounts,rateHistory:rates},null,1));
console.log(`Wrote ${accounts.length} accounts to ${out} (no passwords). Upload it in Admin Dashboard > Import accounts (preview first).`);
