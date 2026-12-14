// Central Approval Center (Admin Dashboard). Reads and decides the existing approval queue (login / password-recovery requests)
// through the admin-recovery function; the server decides who may see or decide each request. No data is created in the browser.
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {CheckCircle2,XCircle,Clock,RefreshCw,Search,History as HistoryIcon,X} from 'lucide-react';
import {supabase} from './api';import * as Auth from './auth.js';
import {Modal,CodeCard} from './admin';

type Hist={event:string;at:string;by?:string;comment?:string;reason?:string};
type Req={id:string;user_code_entered:string;full_name:string;role:string;phone?:string|null;account_status?:string;status:string;request_type:string;requested_at:string;decided_at:string|null;completed_at:string|null;decided_by:string|null;admin_comment:string|null;rejection_reason:string|null;withdrawn?:boolean;history?:Hist[]};
type Pend={kind:'approve'|'reject'|'withdraw';r:Req};

const when=(s?:string|null)=>s?new Date(s).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}):'-';
const TYPE:Record<string,string>={FORGOT:'Forgot password',SETUP:'First-time setup code',RECOVERY_CODE:'Recovery code'};
const GROUP:Record<string,string[]>={pending:['PENDING'],approved:['APPROVED','COMPLETED'],rejected:['REJECTED'],expired:['EXPIRED']};
const LABEL:Record<string,[string,string]>={PENDING:['Pending','w'],APPROVED:['Approved','g'],COMPLETED:['Approved · completed','g'],REJECTED:['Rejected','r'],EXPIRED:['Expired','r']};
const SORTS:Record<string,string>={new:'Newest first',old:'Oldest first',name:'Name A–Z',status:'Status'};
const MIN=5;
type Stats={pending:number;approved:number;rejected:number;expired:number;total:number;decidedToday:number;oldestPending:string|null};

const CSS=`
.ac-stats{display:flex;gap:10px;flex-wrap:wrap;margin:0 0 12px}.ac-stats>div{flex:1 1 110px;background:#fff;border:1px solid var(--line);border-top:3px solid var(--bp-yellow);border-radius:10px;padding:8px 12px;font-size:12px;color:var(--mut);display:flex;flex-direction:column;justify-content:center}.ac-stats b{font-size:18px;color:var(--ink)}
.ac-tabs{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 12px}
.ac-chip{display:inline-flex;align-items:center;gap:8px;min-height:42px;padding:8px 14px;border-radius:99px;border:2px solid var(--bp-blue);background:#fff;color:var(--ink);font-weight:600;cursor:pointer;font-size:14px}
.ac-chip[aria-pressed=true]{background:var(--bp-blue);}
.ac-chip b{background:var(--bp-yellow);border-radius:99px;padding:0 8px;font-size:12px;line-height:20px;min-width:20px;text-align:center}
.ac-tools{display:grid;grid-template-columns:2fr 1fr auto;gap:10px;align-items:center}
.ac-list{display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(min(340px,100%),1fr))}
.ac-card{background:#fff;border:1px solid var(--line);border-left:5px solid var(--bp-blue);border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:8px;min-width:0}
.ac-card.s-PENDING{border-left-color:var(--bp-yellow-d)}.ac-card.s-REJECTED,.ac-card.s-EXPIRED{border-left-color:#c62828}
.ac-head{display:flex;justify-content:space-between;gap:8px;align-items:flex-start}.ac-head b{font-size:16px;word-break:break-word}
.ac-meta{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;font-size:13px;margin:0}.ac-meta dt{color:var(--mut)}.ac-meta dd{margin:0;word-break:break-word}
.ac-note{background:var(--bp-blue-l);border-radius:8px;padding:8px 10px;font-size:13px;word-break:break-word}.ac-note.r{background:#fdecec;color:#8f1d1d}
.ac-act{display:flex;gap:8px;flex-wrap:wrap;margin-top:auto}.ac-act .btn{flex:1 1 120px}
.pill.w{background:var(--bp-yellow-l);color:var(--warn)}
.ac-tl{list-style:none;margin:0;padding:0 0 0 14px;border-left:2px solid var(--line)}.ac-tl li{position:relative;padding:0 0 12px 12px;font-size:13px}.ac-tl li:before{content:"";position:absolute;left:-21px;top:4px;width:10px;height:10px;border-radius:50%;background:var(--bp-blue)}
.ac-tl li.r:before{background:#c62828}.ac-tl li.w:before{background:var(--bp-yellow-d)}
.ac-sk{height:150px;border-radius:12px;background:linear-gradient(90deg,#EDF3F9,#F7FAFD,#EDF3F9);background-size:200% 100%;animation:acsk 1.2s infinite}
@keyframes acsk{to{background-position:-200% 0}}@media(prefers-reduced-motion:reduce){.ac-sk{animation:none}}
.ac-empty{text-align:center;padding:36px 12px;color:var(--mut)}
@media(max-width:700px){.ac-tools{grid-template-columns:1fr}.ac-chip{flex:1 1 auto;justify-content:center}}`;

export default function ApprovalCenter(){
 const [rows,setRows]=useState<Req[]>([]),[load,setLoad]=useState(true),[err,setErr]=useState(''),[ok,setOk]=useState(''),[busy,setBusy]=useState(false),[fresh,setFresh]=useState(false);
 const [f,setF]=useState('pending'),[q,setQ]=useState(''),[sort,setSort]=useState('new'),[pend,setPend]=useState<Pend|null>(null),[det,setDet]=useState<Req|null>(null),[code,setCode]=useState<any>(null);
 const [text,setText]=useState(''),[mErr,setMErr]=useState(''),[stats,setStats]=useState<Stats|null>(null),[live,setLive]=useState(false);
 const seen=useRef<Set<string>|null>(null);
 const reload=useCallback(async(quiet=false,keepErr=false)=>{if(!quiet)setLoad(true);
  try{const [c,st]=await Promise.all([Auth.recoveryApi('center'),Auth.recoveryApi('stats')]);const list:Req[]=c.requests||[];setRows(list);setStats(st.stats||null);if(!keepErr)setErr('');
   if(seen.current&&list.some(r=>r.status==='PENDING'&&!seen.current!.has(r.id)))setFresh(true);seen.current=new Set(list.map(r=>r.id))}
  catch(x:any){setErr(x.message||'Could not load requests.')}setLoad(false)},[]);
 // refresh: realtime on the approval table (RLS filters what arrives; each event triggers a debounced re-read from the server), plus a 20 s poll as fallback
 useEffect(()=>{reload();let t:any;const kick=()=>{clearTimeout(t);t=setTimeout(()=>reload(true),500)};
  const ch=supabase.channel('bp-approval-center').on('postgres_changes',{event:'*',schema:'public',table:'password_recovery_requests'},kick).subscribe((s:string)=>setLive(s==='SUBSCRIBED'));
  const poll=setInterval(()=>{if(!document.hidden)reload(true)},20000);const vis=()=>{if(!document.hidden)reload(true)};document.addEventListener('visibilitychange',vis);
  return()=>{clearTimeout(t);clearInterval(poll);document.removeEventListener('visibilitychange',vis);supabase.removeChannel(ch)}},[reload]);
 const count=(k:string)=>stats?(stats as any)[k]:rows.filter(r=>GROUP[k].includes(r.status)).length;
 const list=useMemo(()=>{const s=q.trim().toLowerCase();
  const l=rows.filter(r=>(f==='all'||GROUP[f].includes(r.status))&&(!s||(r.user_code_entered+' '+r.full_name+' '+r.role+' '+(TYPE[r.request_type]||r.request_type)+' '+(r.decided_by||'')).toLowerCase().includes(s)));
  const t=(r:Req)=>new Date(r.requested_at).getTime();
  return l.sort(sort==='old'?(a,b)=>t(a)-t(b):sort==='name'?(a,b)=>a.full_name.localeCompare(b.full_name):sort==='status'?(a,b)=>a.status.localeCompare(b.status)||t(b)-t(a):(a,b)=>t(b)-t(a))},[rows,f,q,sort]);
 const open=(kind:Pend['kind'],r:Req)=>{setText('');setMErr('');setPend({kind,r})};
 const need=pend&&pend.kind!=='approve';
 const submit=async()=>{if(!pend)return;const {kind,r}=pend,t=text.trim();
  if(need&&t.length<MIN){setMErr('Please give a reason of at least '+MIN+' characters.');return}
  setBusy(true);setMErr('');
  try{
   if(kind==='approve'){const x=await Auth.recoveryApi('decide',{requestId:r.id,approve:true,comment:t});setCode({id:x.userId,code:x.code,exp:x.expiresAt,why:(x.purpose==='SETUP'?'Setup':'Recovery')+' code approved for '+r.full_name});setOk('Request from '+r.user_code_entered+' approved.')}
   else if(kind==='reject'){await Auth.recoveryApi('decide',{requestId:r.id,approve:false,reason:t});setOk('Request from '+r.user_code_entered+' rejected.')}
   else{await Auth.recoveryApi('withdraw',{requestId:r.id,reason:t});setOk('Approval for '+r.user_code_entered+' withdrawn; its code no longer works.')}
   setPend(null);setFresh(false);setDet(null);await reload(true)}
  catch(x:any){if(x.code==='STALE'||/already|closed|Only an approved/i.test(x.message||'')){setPend(null);setDet(null);setErr((x.message||'This request was changed by someone else.')+' The list has been refreshed.');await reload(true,true)}else setMErr(x.message||'The action failed. Nothing was changed.')}
  setBusy(false)};
 const Tab=(k:string,l:string,n?:number)=><button key={k} className="ac-chip" aria-pressed={f===k} onClick={()=>setF(k)}>{l}{n!==undefined&&<b>{n}</b>}</button>;
 const Card=(r:Req)=>{const [l,c]=LABEL[r.status]||[r.status,''];
  return <article key={r.id} className={'ac-card s-'+r.status} aria-label={'Request from '+r.full_name}>
   <div className="ac-head"><div><b>{r.full_name}</b><br/><small style={{color:'var(--mut)'}}>{r.user_code_entered} · {r.role}</small></div><span className={'pill '+c}>{r.withdrawn?'Withdrawn':l}</span></div>
   <dl className="ac-meta"><dt>Request</dt><dd>{TYPE[r.request_type]||r.request_type}</dd><dt>Requested</dt><dd>{when(r.requested_at)}</dd>{r.decided_at&&<><dt>{r.status==='REJECTED'?'Rejected':'Decided'}</dt><dd>{when(r.decided_at)}{r.decided_by&&' by '+r.decided_by}</dd></>}</dl>
   {r.admin_comment&&<div className="ac-note"><b>Admin comment:</b> {r.admin_comment}</div>}
   {r.rejection_reason&&<div className="ac-note r"><b>Reason:</b> {r.rejection_reason}</div>}
   <div className="ac-act">
    {r.status==='PENDING'&&<><button className="btn" disabled={busy} onClick={()=>open('approve',r)}><CheckCircle2 size={16}/>Approve</button><button className="btn red" disabled={busy} onClick={()=>open('reject',r)}><XCircle size={16}/>Reject</button></>}
    {r.status==='APPROVED'&&<button className="btn alt" disabled={busy} onClick={()=>open('withdraw',r)}>Withdraw approval</button>}
    <button className="btn alt" onClick={()=>setDet(r)}><HistoryIcon size={16}/>Details</button></div></article>};
 const dl=det&&(rows.find(r=>r.id===det.id)||det);
 return <><style>{CSS}</style>
  <h2 style={{margin:'0 0 4px'}}>Central Approval Center</h2>
  <p style={{color:'var(--mut)',marginTop:0}}>Review login and password-recovery requests. Every decision is checked on the server, recorded in the audit log, and cannot be made on your own request.</p>
  {fresh&&<div className="ok" role="alert">New approval request received.</div>}
  {err&&<div className="err" role="alert">{err} <button className="btn alt" onClick={()=>reload()}>Retry</button></div>}
  {ok&&<div className="ok" role="status">{ok} <a href="#" onClick={e=>{e.preventDefault();setOk('')}}>Dismiss</a></div>}
  {code&&<CodeCard c={code} onHide={()=>setCode(null)}/>}
  {stats&&<div className="ac-stats" aria-label="Approval statistics"><div><b>{stats.pending}</b>Pending</div><div><b>{stats.approved}</b>Approved</div><div><b>{stats.rejected}</b>Rejected</div><div><b>{stats.decidedToday}</b>Decided today</div><div><b>{stats.oldestPending?when(stats.oldestPending):'-'}</b>Oldest pending</div><div><span className={'pill '+(live?'g':'w')}>{live?'Live':'Auto-refresh'}</span></div></div>}
  <div className="ac-tabs" role="group" aria-label="Quick filters">{Tab('pending','Pending',count('pending'))}{Tab('approved','Approved',count('approved'))}{Tab('rejected','Rejected',count('rejected'))}{count('expired')>0&&Tab('expired','Expired',count('expired'))}{Tab('all','All',rows.length)}</div>
  <div className="card"><div className="ac-tools">
   <div style={{position:'relative'}}><Search size={16} style={{position:'absolute',left:12,top:14,color:'var(--mut)'}}/><input style={{paddingLeft:36}} aria-label="Search requests" placeholder="Search name, User ID, role, type" value={q} onChange={e=>setQ(e.target.value)}/></div>
   <select aria-label="Sort requests" value={sort} onChange={e=>setSort(e.target.value)}>{Object.keys(SORTS).map(k=><option key={k} value={k}>{SORTS[k]}</option>)}</select>
   <button className="btn alt" onClick={()=>reload()} disabled={load}><RefreshCw size={16}/>Refresh</button></div></div>
  {load?<div className="ac-list" aria-busy="true" aria-label="Loading requests"><div className="ac-sk"/><div className="ac-sk"/><div className="ac-sk"/></div>
   :err&&!rows.length?<div className="card ac-empty" role="status"><p><b>Requests could not be loaded.</b></p><p style={{fontSize:13}}>{err}</p></div>
   :list.length?<div className="ac-list">{list.map(Card)}</div>
   :<div className="card ac-empty"><Clock size={28}/><p><b>{rows.length?'No requests match this view.':'No approval requests yet.'}</b></p><p style={{fontSize:13}}>{rows.length?'Try another filter or clear the search.':'New requests appear here as soon as someone asks for help signing in.'}</p>{(q||f!=='all')&&rows.length>0&&<button className="btn alt" onClick={()=>{setQ('');setF('all')}}>Show all requests</button>}</div>}
  {pend&&<Modal><h3>{pend.kind==='approve'?'Approve request':pend.kind==='reject'?'Reject request':'Withdraw approval'}</h3>
   <p style={{fontSize:14}}><b>{pend.r.full_name}</b> ({pend.r.user_code_entered}, {pend.r.role}) · {TYPE[pend.r.request_type]||pend.r.request_type} · requested {when(pend.r.requested_at)}</p>
   <p style={{fontSize:13,color:'var(--mut)'}}>{pend.kind==='approve'?'Confirm you have verified this is really the person. Approving creates a single-use code, shown once, that you give them privately.':pend.kind==='reject'?'The person gets no code and must ask again. The reason is saved in the approval history.':'The unused code stops working immediately. The reason is saved in the approval history.'}</p>
   <label htmlFor="ac-text">{need?'Reason (required, at least '+MIN+' characters)':'Admin comment (optional)'}</label>
   <textarea id="ac-text" rows={3} maxLength={500} autoFocus style={{width:'100%',boxSizing:'border-box'}} value={text} onChange={e=>{setText(e.target.value);setMErr('')}}/>
   <small style={{color:'var(--mut)'}}>{text.length}/500</small>
   {mErr&&<div className="err" role="alert">{mErr}</div>}
   <div className="row" style={{marginTop:10}}><button className={'btn '+(pend.kind==='approve'?'':'red')} disabled={busy||(!!need&&text.trim().length<MIN)} onClick={submit}>{busy?'Working…':pend.kind==='approve'?'Confirm approval':pend.kind==='reject'?'Confirm rejection':'Confirm withdrawal'}</button><button className="btn alt" disabled={busy} onClick={()=>setPend(null)}>Cancel</button></div></Modal>}
  {dl&&!pend&&<Modal><div className="ac-head"><h3 style={{margin:0}}>Request details</h3><button className="btn alt" aria-label="Close" onClick={()=>setDet(null)}><X size={16}/></button></div>
   <dl className="ac-meta" style={{margin:'12px 0'}}><dt>Name</dt><dd>{dl.full_name}</dd><dt>User ID</dt><dd>{dl.user_code_entered}</dd><dt>Role</dt><dd>{dl.role}</dd>{dl.phone&&<><dt>Phone</dt><dd>{dl.phone}</dd></>}<dt>Request</dt><dd>{TYPE[dl.request_type]||dl.request_type}</dd><dt>Status</dt><dd><span className={'pill '+(LABEL[dl.status]?.[1]||'')}>{dl.withdrawn?'Withdrawn':LABEL[dl.status]?.[0]||dl.status}</span></dd><dt>Requested</dt><dd>{when(dl.requested_at)}</dd>{dl.decided_at&&<><dt>Decided</dt><dd>{when(dl.decided_at)}{dl.decided_by&&' by '+dl.decided_by}</dd></>}{dl.completed_at&&<><dt>Completed</dt><dd>{when(dl.completed_at)}</dd></>}<dt>Admin comment</dt><dd>{dl.admin_comment||'-'}</dd><dt>Rejection reason</dt><dd>{dl.rejection_reason||'-'}</dd></dl>
   <h4 style={{margin:'6px 0'}}>Approval history</h4>
   <ul className="ac-tl">{(dl.history||[]).map((h,i)=><li key={i} className={/reject|withdrawn|expired/i.test(h.event)?'r':h.event==='Requested'?'w':''}><b>{h.event}</b> · {when(h.at)}{h.by&&<> · {h.by}</>}{h.comment&&<div>Comment: {h.comment}</div>}{h.reason&&<div>Reason: {h.reason}</div>}</li>)}</ul>
   <div className="ac-act">{dl.status==='PENDING'&&<><button className="btn" onClick={()=>open('approve',dl)}>Approve</button><button className="btn red" onClick={()=>open('reject',dl)}>Reject</button></>}{dl.status==='APPROVED'&&<button className="btn alt" onClick={()=>open('withdraw',dl)}>Withdraw approval</button>}<button className="btn alt" onClick={()=>setDet(null)}>Close</button></div></Modal>}
 </>}
