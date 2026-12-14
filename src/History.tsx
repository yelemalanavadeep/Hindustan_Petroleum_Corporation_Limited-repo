// Version history, backups and restore. Restores only replace website settings in the draft; business records are never touched.
import {useState} from 'react';import {siteApi} from './content/api';
export default function History({hist,base,run,load,dirty,canPublish}:{hist:any[];base:number;run:(f:()=>Promise<any>,ok?:string)=>void;load:()=>Promise<void>;dirty:boolean;canPublish:boolean}){
 const [note,setNote]=useState('');
 const apply=(question:string,action:string,body:any)=>{if(window.confirm(question+(dirty?' Unsaved edits will be lost.':'')+' The current draft is backed up first. Nothing goes live until you publish.'))run(async()=>{await siteApi(action,{...body,baseVersion:base});await load()},'Restored to draft. Preview it, then publish.')};
 const download=(id:number)=>run(async()=>{const v=await siteApi('version',{id}),a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(v.doc,null,1)],{type:'application/json'}));a.download='website-backup-'+id+'.json';a.click();URL.revokeObjectURL(a.href)});
 return <div className="card"><h3>Version history and backups</h3>
  <div className="row"><input placeholder="Backup note" maxLength={300} value={note} onChange={e=>setNote(e.target.value)}/><button className="btn" disabled={dirty} onClick={()=>run(async()=>{await siteApi('backup',{note});setNote('');await load()},'Backup created.')}>Back up saved draft</button></div>
  <label>Import a backup file</label><input type="file" accept=".json,application/json" disabled={!canPublish} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)run(async()=>{const d=JSON.parse(await f.text());apply('Import '+f.name+'?','import',{doc:d})})}}/>
  {hist.map(h=><div key={h.id} className="row" style={{flexWrap:'wrap',marginBottom:8}}><span style={{flex:1}}>#{h.id} {h.kind}{h.live?' (live)':''} · {new Date(h.createdAt).toLocaleString('en-IN')} · {h.createdBy||'System'}{h.note?' · '+h.note:''}</span>
   <button className="btn alt" onClick={()=>download(h.id)}>Download</button><button className="btn alt" disabled={!canPublish} onClick={()=>apply('Restore version #'+h.id+'?','restore',{id:h.id})}>Restore</button></div>)}</div>}
