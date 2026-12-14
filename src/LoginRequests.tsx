// Owner view of login help requests. The server decides who may see and approve them.
import {useCallback,useEffect,useRef,useState} from 'react';import {Link} from 'react-router-dom';
import * as Auth from './auth.js';

const TYPE:Record<string,string>={FORGOT:'Forgot password',SETUP:'Setup code',RECOVERY_CODE:'Recovery code'};
const PILL:Record<string,string>={PENDING:'',APPROVED:'g',COMPLETED:'g',REJECTED:'r',EXPIRED:'r'};
const when=(s:string)=>s?new Date(s).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}):'-';

export function LoginRequests({compact}:{compact?:boolean}){
 const [rows,setRows]=useState<any[]>([]),[e,setE]=useState(''),[code,setCode]=useState<any>(null),[busy,setBusy]=useState(false),[fresh,setFresh]=useState(false);
 const seen=useRef<Set<string>|null>(null);
 const load=useCallback(async()=>{try{const list=(await Auth.recoveryApi('list')).requests;setRows(list);setE('');
   if(seen.current&&list.some((r:any)=>r.status==='PENDING'&&!seen.current!.has(r.id)))setFresh(true);
   seen.current=new Set(list.map((r:any)=>r.id))}catch(x:any){setE(x.message)}},[]);
 useEffect(()=>{load();const t=setInterval(()=>{if(!document.hidden)load()},20000);return()=>clearInterval(t)},[load]);
 const act=async(a:string,r:any)=>{
  if(a==='approve'&&!window.confirm('Have you confirmed this is really '+r.full_name+' ('+r.user_code_entered+')?'))return;
  setBusy(true);setE('');setFresh(false);
  try{const x=await Auth.recoveryApi(a,{requestId:r.id});if(a==='approve')setCode({...x,name:r.full_name});await load()}catch(z:any){setE(z.message)}
  setBusy(false)};
 const pending=rows.filter(r=>r.status==='PENDING').length,shown=compact?rows.filter(r=>r.status==='PENDING'):rows;
 if(compact&&!pending&&!code)return null;
 return <div className="card scroll">
  <h3>Login requests {pending>0&&<span className="pill r">{pending} pending</span>}</h3>
  {fresh&&<div className="ok" role="alert">New login request received.</div>}{e&&<div className="err">{e}</div>}
  {code&&<div className="ok"><p>{code.purpose==='SETUP'?'Setup code':'Recovery code'} for {code.name} ({code.userId}). Shown only once. Give it to them directly; it expires {when(code.expiresAt)}.</p>
   <p style={{fontSize:18,userSelect:'all',fontWeight:700}}>{code.code}</p>
   <p>They choose “I have a {code.purpose==='SETUP'?'setup':'recovery'} code” on the sign-in page.</p>
   <button className="btn" onClick={()=>navigator.clipboard?.writeText(code.code)}>Copy</button> <button className="btn alt" onClick={()=>setCode(null)}>Hide</button></div>}
  {shown.length>0?<table><thead><tr><th>Name</th><th>Employee ID</th><th>Role</th><th>Request</th><th>Date</th><th>Status</th><th>Action</th></tr></thead><tbody>
   {shown.map(r=><tr key={r.id}><td>{r.full_name}</td><td>{r.user_code_entered}</td><td>{r.role}</td><td>{TYPE[r.request_type]||r.request_type}</td><td>{when(r.requested_at)}</td><td><span className={'pill '+(PILL[r.status]||'')}>{r.status}</span></td>
    <td>{r.status==='PENDING'&&<><button className="btn" disabled={busy} onClick={()=>act('approve',r)}>Approve</button> <button className="btn red" disabled={busy} onClick={()=>act('reject',r)}>Reject</button></>}
     {r.status==='APPROVED'&&<button className="btn alt" disabled={busy} onClick={()=>act('cancel',r)}>Withdraw</button>}</td></tr>)}</tbody></table>:<p>No requests.</p>}
  {compact&&<p><Link to="/login-requests">View all requests</Link></p>}
 </div>}
