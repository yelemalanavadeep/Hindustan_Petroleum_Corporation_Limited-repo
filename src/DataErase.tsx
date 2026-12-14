// Export & Erase All Data. The server (data-erase) enforces who may do this; this screen only walks through the steps.
import {useEffect,useRef,useState} from 'react';
import {User} from './db';import * as D from './db';import {fn} from './api';
import {buildBackup,verifyBackup} from './backup.js';

const ERASED='Fuel transactions and payment details, transaction edits and corrections, attendance and clock-in/out records, shift history and reconciliations, deliveries, tank dips, nozzle readings, expenses and receipts, business audit log, import history, and older fuel rate history.';
const KEPT='Login accounts, employee details and shift assignments, permissions, security and account logs, current fuel rates, fuel types and opening stock, nozzles, and app settings.';
const call=(action:string,body:Record<string,any>={})=>fn('data-erase',{action,...body},{timeout:180000});

export function DataErase({u}:{u:User}){
 const [info,setInfo]=useState<any>(null),[err,setErr]=useState(''),[done,setDone]=useState(''),[busy,setBusy]=useState(false);
 const [backup,setBackup]=useState<any>(null),[sent,setSent]=useState(false),[saved,setSaved]=useState(false),[phrase,setPhrase]=useState(''),[pw,setPw]=useState('');
 const lock=useRef(false);   // blocks double clicks before React re-renders
 const run=async(f:()=>Promise<void>)=>{if(lock.current)return;lock.current=true;setBusy(true);setErr('');try{await f()}catch(e:any){setErr(e.message)}finally{lock.current=false;setBusy(false)}};
 const load=()=>call('status').then(setInfo).catch(e=>setErr(e.message));
 useEffect(()=>{load()},[u.id]);
 const reset=()=>{setBackup(null);setSent(false);setSaved(false);setPhrase('');setPw('')};

 const create=()=>run(async()=>{reset();setDone('');
  const r=await call('export'),bytes=buildBackup(r);verifyBackup(bytes,r);
  const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(b=>b.toString(16).padStart(2,'0')).join('');
  setBackup({jobId:r.jobId,stored:r.stored,counts:r.counts,sha,size:bytes.length,url:URL.createObjectURL(new Blob([bytes],{type:'application/zip'})),name:'backup-'+r.generatedAt.slice(0,19).replace(/[:T]/g,'-')+'.zip'})});
 useEffect(()=>()=>{if(backup)URL.revokeObjectURL(backup.url)},[backup]);
 const download=()=>run(async()=>{const a=document.createElement('a');a.href=backup.url;a.download=backup.name;document.body.appendChild(a);a.click();a.remove();
  await call('downloaded',{jobId:backup.jobId,sha256:backup.sha});setSent(true)});
 const erase=()=>run(async()=>{const jobId=backup.jobId;
  try{await call('execute',{jobId,phrase,password:pw})}
  catch(e:any){                                           // a lost connection does not mean it failed: ask the server
   if(e.code==='NETWORK'){const s=await call('job',{jobId}).catch(()=>null);if(!s)throw new Error('Connection lost. Check your records before trying again.');if(s.status!=='DONE')throw new Error('The erase has not completed. Check your records, then try again.')}
   else{setPw('');throw e}}
  const stored=backup.stored;reset();setDone('Success: all business records listed below were erased. Keep your backup file safe.'+(stored?' A copy is also in backup history, under Backup & Recovery.':''));
  if(u.role!=='ADMIN')await D.refresh().catch(()=>{})});

 if(!info)return <div className="card">{err?<div className="err">{err}</div>:'Loading…'}</div>;
 if(!info.allowed)return <div className="card"><h3>Not authorized</h3><p>Only the Owner, or an Admin the Owner has authorized, can use this.</p></div>;
 const total=backup?Object.values(backup.counts).reduce((a:number,b:any)=>a+b,0):0;
 return <><h1>Export & erase all data</h1>
  {done&&<div className="ok">{done}</div>}{err&&<div className="err">{err}</div>}
  <div className="card"><h3>What happens</h3><p><b>Permanently erased:</b> {ERASED}</p><p><b>Kept:</b> {KEPT}</p>
   <p style={{color:'var(--warn)'}}>Stop sales and clock-ins first. Stock figures restart from the opening stock, so check it afterwards.</p></div>
  <div className="card"><h3>1. Create and check the backup</h3><button className="btn" disabled={busy} onClick={create}>{busy&&!backup?'Working…':'Create backup'}</button>
   {backup&&<div className="ok">Backup checked and readable: {String(total)} records, {(backup.size/1024).toFixed(1)} KB. Complete the next steps within 15 minutes.</div>}</div>
  {backup&&<div className="card"><h3>2. Download it</h3><button className="btn gold" disabled={busy} onClick={download}>{sent?'Download again':'Download backup'}</button>
   {sent&&<p>Download started: {backup.name}. Open the file and make sure it is on your device.</p>}</div>}
  {backup&&sent&&<div className="card"><h3>3. Final confirmation</h3><div className="err">{backup.stored?'This removes the records from every screen. An authorized Admin can add them back from Backup & Recovery, which restores business records only.':'This is irreversible. Erased records cannot be restored from inside the app.'}</div>
   <label><input type="checkbox" checked={saved} onChange={e=>setSaved(e.target.checked)}/> I opened the backup file and saved it safely</label>
   <label>Type ERASE ALL DATA</label><input value={phrase} onChange={e=>setPhrase(e.target.value)} autoComplete="off"/>
   <label>Your password</label><input type="password" value={pw} onChange={e=>setPw(e.target.value)} autoComplete="current-password"/><br/><br/>
   <div className="row"><button className="btn red" disabled={busy||!saved||phrase!=='ERASE ALL DATA'||!pw} onClick={erase}>{busy?'Working…':'Permanently erase data'}</button><button className="btn alt" disabled={busy} onClick={reset}>Cancel</button></div></div>}
  {info.isOwner&&<div className="card"><h3>Admins allowed to export and erase</h3>
   {info.admins.length?info.admins.map((a:any)=><label key={a.id}><input type="checkbox" checked={a.allowed} disabled={busy} onChange={e=>{const allow=e.target.checked;run(async()=>{await call('set-admin',{profileId:a.id,allow});await load()})}}/> {a.name} ({a.userId})</label>):<p>No Admin accounts.</p>}</div>}
 </>}
