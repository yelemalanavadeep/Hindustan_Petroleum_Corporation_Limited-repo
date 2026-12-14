// Backup & Recovery (Admin Dashboard). The server (data-backup) enforces who may do what; this screen walks through the steps.
import {useCallback,useEffect,useRef,useState} from 'react';
import {supabase,fn} from './api';import {User} from './db';import {Modal} from './admin';import {DataErase} from './DataErase';
import {buildBackup,verifyBackup,unzip} from './backup.js';

const call=<T=any,>(action:string,body:Record<string,any>={})=>fn<T>('data-backup',{action,...body},{timeout:180000});
const when=(s?:string|null)=>s?new Date(s).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}):'-';
const size=(n:number)=>n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(1)+' MB';
const NAMES:Record<string,string>={fuel_rates:'Fuel rate history',transactions:'Fuel transactions',corrections:'Correction requests',transaction_edits:'Transaction edits',attendance:'Attendance',attendance_breaks:'Breaks',
 attendance_audit:'Attendance history',attendance_corrections:'Attendance corrections',shift_history:'Shift history',fuel_deliveries:'Deliveries',tank_dips:'Tank dips',nozzle_readings:'Nozzle readings',
 shift_reconciliations:'Shift reconciliations',expenses:'Expenses and receipts',audit_log:'Business audit log',import_batches:'Import batches',import_rows:'Imported rows'};
const STATE:Record<string,[string,string]>={OK:['Verified','g'],FAILED:['Failed check','r'],UNCHECKED:['Not checked','']};
type Row={id:string;kind:string;createdAt:string;createdBy:string;total:number;size:number;integrity:string;verifiedAt:string|null;downloadedAt:string|null;erasedAt:string|null;restoredAt:string|null};
type Source={backupId?:string;data?:string;label:string};

export default function BackupRecovery({u}:{u:User}){
 const [view,setView]=useState<'backups'|'erase'>('backups');
 return <><div className="row" style={{flexWrap:'wrap',marginBottom:12}}>
   <button className={'btn '+(view==='backups'?'':'alt')} onClick={()=>setView('backups')}>Backups and restore</button>
   <button className={'btn '+(view==='erase'?'':'alt')} onClick={()=>setView('erase')}>Erase data</button></div>
  {view==='backups'?<Backups/>:<DataErase u={u}/>}</>}

function Backups(){
 const [info,setInfo]=useState<any>(null),[rows,setRows]=useState<Row[]|null>(null),[err,setErr]=useState(''),[ok,setOk]=useState(''),[busy,setBusy]=useState('');
 const [file,setFile]=useState<any>(null),[restore,setRestore]=useState<Source|null>(null);
 const lock=useRef(false);   // one action at a time, even on a double click
 const run=async(label:string,f:()=>Promise<void>)=>{if(lock.current)return;lock.current=true;setBusy(label);setErr('');setOk('');try{await f()}catch(e:any){setErr(e.message)}finally{lock.current=false;setBusy('')}};
 const load=useCallback(async()=>{try{const s=await call('status');setInfo(s);if(s.allowed)setRows((await call('list')).backups)}catch(e:any){setErr(e.message)}},[]);
 useEffect(()=>{load()},[load]);

 const create=()=>run('create',async()=>{const r=await call('create');await load();
  if(!r.check.ok)throw new Error('The backup was saved but failed its check: '+r.check.problems.join(', '));
  setOk('Backup created and verified. Download it to keep a copy outside the database.')});
 const download=(b:Row)=>run('download'+b.id,async()=>{const r=await call('get',{backupId:b.id});
  const bytes=buildBackup(r);verifyBackup(bytes,r);                       // the finished ZIP is read back and compared before it is handed over
  const url=URL.createObjectURL(new Blob([bytes],{type:'application/zip'})),a=document.createElement('a'),name='backup-'+r.generatedAt.slice(0,19).replace(/[:T]/g,'-')+'.zip';
  a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
  await call('downloaded',{backupId:b.id});await load();setOk('Download started: '+name)});
 const verify=(b:Row)=>run('verify'+b.id,async()=>{const r=await call('verify',{backupId:b.id});await load();
  if(r.ok)setOk('Integrity check passed: checksum and record counts match.');else throw new Error('Integrity check failed: '+r.problems.join(', ')+'. Do not rely on this copy.')});
 const checkFile=(f:File)=>run('file',async()=>{setFile(null);
  let data:string|undefined;try{data=unzip(new Uint8Array(await f.arrayBuffer())).get('data.json')}catch(e:any){throw new Error(e.message||'The file could not be read.')}   // unzip checks every entry's CRC
  if(!data)throw new Error('This is not a backup ZIP from this system (data.json is missing).');
  const m=await call('check-file',{data});setFile({...m,name:f.name,data})});

 if(!info)return <div className="card">{err?<><div className="err">{err}</div><button className="btn" onClick={()=>{setErr('');load()}}>Try again</button></>:'Loading…'}</div>;
 if(!info.allowed)return <div className="card"><h3>Not authorized yet</h3><p>Backup and restore are limited to the Owner and Admins the Owner has authorized. Ask the Owner to open "Export & erase all data" and tick your account.</p></div>;
 return <>{err&&<div className="err">{err}</div>}{ok&&<div className="ok">{ok}</div>}
  <div className="card"><h3>Two different kinds of backup</h3><div className="grid" style={{gridTemplateColumns:'repeat(auto-fit,minmax(min(280px,100%),1fr))'}}>
   <div><b>Data export (this page)</b><p style={{fontSize:13}}>Business records: sales, attendance, shifts, stock, expenses, rate history and the business audit log. Downloads as a ZIP. Missing records can be added back from here.</p></div>
   <div><b>Full database backup (Supabase)</b><p style={{fontSize:13}}>Everything, including logins, passwords, permissions, security logs, website settings and the database structure. Make it in the Supabase dashboard or with pg_dump. This page cannot create or restore one.</p></div></div>
   <p style={{fontSize:13,color:'var(--warn)'}}>A ZIP from this page cannot rebuild a lost or new Supabase project. Staff names and settings inside it are for reference and are not restored.</p>
   <button className="btn" disabled={!!busy} onClick={create}>{busy==='create'?'Creating…':'Create backup'}</button></div>

  <div className="card scroll"><h3>Backup history</h3>
   {!rows?<p>Loading…</p>:!rows.length?<p style={{color:'var(--mut)'}}>No backups yet. Create the first one above.</p>:
   <table><thead><tr><th>Created</th><th>Type</th><th>Records</th><th>Status</th><th>Downloaded</th><th>Restored</th><th>Actions</th></tr></thead><tbody>{rows.map(b=>{const [l,c]=STATE[b.integrity]||[b.integrity,''];
    return <tr key={b.id}><td>{when(b.createdAt)}<br/><small>by {b.createdBy}</small></td>
     <td>{b.kind==='PRE_ERASE'?'Before erase':'Manual'}{b.kind==='PRE_ERASE'&&<><br/><small>{b.erasedAt?'Data erased '+when(b.erasedAt):'Erase not carried out'}</small></>}</td>
     <td>{b.total}<br/><small>{size(b.size)}</small></td><td><span className={'pill '+c}>{l}</span>{b.verifiedAt&&<><br/><small>{when(b.verifiedAt)}</small></>}</td>
     <td>{b.downloadedAt?when(b.downloadedAt):'Not yet'}</td><td>{when(b.restoredAt)}</td>
     <td><div className="row" style={{flexWrap:'wrap'}}><button className="btn alt" disabled={!!busy} onClick={()=>download(b)}>{busy==='download'+b.id?'Preparing…':'Download'}</button>
      <button className="btn alt" disabled={!!busy} onClick={()=>verify(b)}>{busy==='verify'+b.id?'Checking…':'Verify'}</button>
      <button className="btn alt" disabled={!!busy||b.integrity==='FAILED'} onClick={()=>setRestore({backupId:b.id,label:'backup of '+when(b.createdAt)})}>Restore</button></div></td></tr>})}</tbody></table>}</div>

  <div className="card"><h3>Check a downloaded file</h3><p style={{fontSize:13}}>Confirms that a ZIP is undamaged and unchanged since this system created it. Only a file that passes can be restored.</p>
   <input type="file" accept=".zip,application/zip" aria-label="Backup ZIP file" disabled={!!busy} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)checkFile(f)}}/>
   {busy==='file'&&<p>Checking…</p>}
   {file&&<><div className="ok">{file.name} is intact and matches the backup of {when(file.createdAt)} ({file.total} records).</div>
    <button className="btn alt" disabled={!!busy} onClick={()=>setRestore({data:file.data,label:file.name})}>Restore from this file</button></>}</div>
  {restore&&<RestoreDialog src={restore} onClose={()=>{setRestore(null);load()}}/>}</>}

function RestoreDialog({src,onClose}:{src:Source;onClose:()=>void}){
 const [p,setP]=useState<any>(null),[result,setResult]=useState<any>(null),[err,setErr]=useState(''),[busy,setBusy]=useState(false),[pw,setPw]=useState(''),[code,setCode]=useState(''),[phrase,setPhrase]=useState('');
 const lock=useRef(false);
 const body=src.data?{data:src.data}:{backupId:src.backupId};
 useEffect(()=>{call('preview',body).then(setP).catch(e=>setErr(e.message))},[src]);
 const restore=async()=>{if(lock.current)return;lock.current=true;setBusy(true);setErr('');try{
   const f=await supabase.auth.mfa.listFactors();if(f.error)throw f.error;const totp=(f.data?.totp||[]).find((x:any)=>x.status==='verified');
   if(!totp)throw new Error('No authenticator app is set up for this account.');
   const v=await supabase.auth.mfa.challengeAndVerify({factorId:totp.id,code:code.trim()});if(v.error)throw new Error('That authenticator code was not accepted. Nothing was changed.');
   try{setResult((await call('restore',{restoreId:p.restoreId,phrase,password:pw,...(src.data?{data:src.data}:{})})).result)}
   catch(e:any){if(e.code!=='NETWORK')throw e;                              // a lost connection does not mean it failed: ask the server
    const s=await call('restore-status',{restoreId:p.restoreId}).catch(()=>null);
    if(s?.status==='DONE')setResult(s.result);else throw new Error(s?'The restore has not completed. You can try again.':'Connection lost. Close this and check the backup history before trying again.')}
  }catch(e:any){setErr(e.message)}setPw('');setCode('');lock.current=false;setBusy(false)};
 const plan=result||p?.plan,tables=plan?Object.keys(NAMES).filter(t=>plan[t]?.inBackup):[],sum=(k:string)=>tables.reduce((s,t)=>s+plan[t][k],0);
 return <Modal><h3>{result?'Restore complete':'Restore'}: {src.label}</h3>
  {err&&<div className="err">{err}</div>}{!p&&!err&&<p>Comparing the backup with current data…</p>}
  {plan&&<>{result?<div className="ok">{sum('restored')} records were added back.</div>:<p style={{fontSize:13}}>A trial run shows what will happen. Restoring only adds missing records. It never overwrites or deletes current ones, and never changes today's fuel prices.</p>}
   <div className="scroll"><table><thead><tr><th>Data</th><th>In backup</th><th>{result?'Added':'Will add'}</th><th>Already there</th><th>Current kept</th><th>Cannot add</th></tr></thead><tbody>
    {tables.map(t=><tr key={t}><td>{NAMES[t]}</td><td>{plan[t].inBackup}</td><td><b>{plan[t].restored}</b></td><td>{plan[t].present}</td><td>{plan[t].kept}</td><td>{plan[t].blocked}</td></tr>)}</tbody></table></div>
   {!tables.length&&<p>This backup has no records.</p>}
   <p style={{fontSize:12,color:'var(--mut)'}}>Current kept: a newer or different current record, or a fuel price that would replace today's. Cannot add: a record it depends on is missing.</p></>}
  {p&&!result&&(sum('restored')===0?<p><b>There is nothing to add.</b> Current data already covers this backup.</p>:<>
   <label>Your password</label><input type="password" autoComplete="current-password" value={pw} onChange={e=>setPw(e.target.value)}/>
   <label>6-digit code from your authenticator app</label><input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e=>setCode(e.target.value)}/>
   <label>Type RESTORE DATA</label><input autoComplete="off" value={phrase} onChange={e=>setPhrase(e.target.value)}/></>)}
  <div className="row" style={{marginTop:12}}><button className="btn alt" disabled={busy} onClick={onClose}>{result?'Close':'Cancel'}</button>
   {p&&!result&&sum('restored')>0&&<button className="btn" disabled={busy||!pw||code.trim().length!==6||phrase!=='RESTORE DATA'} onClick={restore}>{busy?'Restoring…':'Restore '+sum('restored')+' records'}</button>}</div></Modal>}
