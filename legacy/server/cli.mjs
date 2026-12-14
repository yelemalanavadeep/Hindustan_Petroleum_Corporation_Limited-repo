#!/usr/bin/env node
// Run on the machine that hosts the server. One-time codes are printed ONCE to this terminal and stored only as hashes.
//   node server/cli.mjs init              create OWN001/MGR001/ACC001/EMP001-EMP004 with temporary passwords (printed once; forced change at first login). Existing accounts are never touched.
//   node server/cli.mjs add-employee "Name"  create the next EMP### with a temporary password
//   node server/cli.mjs setup-code <ID>   new activation code for an account that has not been activated yet
//   node server/cli.mjs reset-code <ID>   reset code for an ACTIVE account (e.g. the owner forgot the password)
//   node server/cli.mjs reset-all --yes [--only ID,ID]   invalidate old passwords; every account keeps its identity and gets a new one-time setup code
//   node server/cli.mjs import-roster <file.json>        create missing central accounts from [{id,name,role}]; existing accounts untouched
//   node server/cli.mjs status            list accounts and their status (no secrets)
import {mkdirSync,existsSync,readFileSync} from 'node:fs';import {dirname} from 'node:path';import * as A from './auth.mjs';
const path=process.env.BP_DB_PATH||'data/auth.sqlite';mkdirSync(dirname(path),{recursive:true});const db=A.openStore(path);
const [cmd,id]=process.argv.slice(2);const show=(rows)=>{console.log('\nONE-TIME CODES - shown once, valid 7 days, single use. Hand each to its person privately.\n');for(const [i,c] of rows)console.log(i.padEnd(8),c);console.log('')};
try{
 if(cmd==='init'){const r=A.provisionInitial(db);for(const i of r.existing)console.log(i+': already exists - left unchanged');if(r.created.length){console.log('\nTEMPORARY PASSWORDS - shown once, stored only as hashes. Each person MUST change theirs at first login.\n');for(const c of r.created)console.log(c.id.padEnd(8),c.role.padEnd(11),c.tempPassword);console.log('')}}
 else if(cmd==='add-employee'){const r=A.createWithTempPassword(db,{role:'EMPLOYEE',name:id||'Employee'});console.log('\nCreated '+r.id+'. Temporary password (shown once): '+r.tempPassword+'\n')}
 else if(cmd==='setup-code'&&id)show([[id,A.issueSetupCode(db,id)]]);
 else if(cmd==='reset-code'&&id)show([[id,A.issueResetCode(db,id)]]);
 else if(cmd==='reset-all'){
  const args=process.argv.slice(3);if(!args.includes('--yes')){console.error('This invalidates every existing password. Re-run with --yes to confirm.');process.exit(2)}
  const oi=args.indexOf('--only'),ids=oi>=0?String(args[oi+1]||'').split(',').map(x=>x.trim()).filter(Boolean):null;if(oi>=0&&!ids.length){console.error('--only needs a comma-separated list of User IDs.');process.exit(2)}
  if(existsSync(path)){const bk=path+'.backup-'+new Date().toISOString().replace(/[:.]/g,'-');A.backupTo(db,bk);console.log('Backup written: '+bk+'  (it still contains the OLD password hashes - delete it once you are satisfied)')}
  const r=A.resetAllPasswords(db,{ids});console.log('Reset '+(r.codes.length+r.disabled.length)+' accounts. Names, roles, User IDs and all other data are unchanged.');
  if(r.disabled.length)console.log('Left DISABLED (password cleared, no code issued): '+r.disabled.join(', '));if(r.codes.length)show(r.codes)}
 else if(cmd==='import-roster'&&id){const list=JSON.parse(readFileSync(id,'utf8'));const r=A.importAccounts(db,list,'SYSTEM',{allowOwner:true});
  if(r.skipped.length)console.log('Already existed, left unchanged: '+r.skipped.join(', '));if(r.invalid.length)console.log('Invalid entries skipped: '+r.invalid.join(', '));if(r.created.length)show(r.created.map(c=>[c.id,c.code]))}
 else if(cmd==='status'){for(const a of A.listAccounts(db))console.log(a.user_id.padEnd(8),a.role.padEnd(11),a.status)}
 else{console.log('Usage: node server/cli.mjs init | setup-code <ID> | reset-code <ID> | reset-all --yes | import-roster <file> | status');process.exit(2)}
}catch(e){console.error('Error:',e.message);process.exit(1)}
