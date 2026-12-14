// Admin Overview: read-only landing view of the Admin Dashboard. Every figure is read live from Supabase
// (RLS + aal2 enforced by the database; no service key exists in the browser). Sources: rpc admin_overview_stats /
// admin_overview_activity (migration 0020) plus the same RLS-protected tables the Security and Audit tabs read.
// Refresh: Supabase realtime on profiles, security_events, account_audit, password_recovery_requests (debounced re-read),
// and a 30 s poll while the tab is visible (auth.sessions cannot be streamed, and this is the fallback if realtime drops).
import {useCallback,useEffect,useRef,useState,ReactNode} from 'react';
import {Users,UserCheck,UserX,Hourglass,Activity,ShieldAlert,MonitorSmartphone,Server,History,RefreshCw,KeyRound,ScrollText,Lock,Upload,ChevronRight,AlertTriangle,Radio} from 'lucide-react';
import {supabase,configured} from './api';import * as D from './db';import {User} from './db';import {Ch} from './lazyChart';
const when=(s?:string|null)=>s?new Date(s).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}):'-';
const num=(n:any)=>Number(n??0).toLocaleString('en-IN');
const nice=(s:string)=>String(s||'').replace(/_/g,' ');
type S<T>={st:'load'|'ok'|'err'|'deny';v?:T;e?:string;ms?:number};
const deny=(x:any)=>x?.code==='42501'||/permission denied/i.test(x?.message||'');
async function run<T>(f:()=>Promise<T>):Promise<S<T>>{const t0=performance.now();try{const v=await f();return{st:'ok',v,ms:Math.round(performance.now()-t0)}}catch(x:any){return deny(x)?{st:'deny',e:x.message}:{st:'err',e:x?.message||'Request failed'}}}
const rowsOf=async(q:any)=>{const {data,error}=await q;if(error)throw error;return data||[]};
const rpc=async(n:string,a?:any)=>{const {data,error}=await supabase.rpc(n,a);if(error)throw error;return data};
const DAY=864e5,iso=(ms:number)=>new Date(ms).toISOString();
const sevPill=(s:string)=>s==='info'?'g':'r';
/** one section of the stats snapshot: loading / error follow the snapshot, a section the caller may not see is "no access" */
const part=(s:S<any>,k:string):S<any>=>s.st!=='ok'?s:s.v?.[k]==null?{st:'deny'}:{st:'ok',v:s.v[k]};
const CSS=`
.ov-kpis{display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));margin-bottom:16px}
.ov-kpi{display:flex;flex-direction:column;gap:6px;text-align:left;font:inherit;color:var(--ink);cursor:pointer;width:100%;background:#fff;border:1px solid var(--line);border-top:3px solid var(--bp-yellow);border-radius:var(--r);padding:16px;box-shadow:0 1px 3px #003B7026;transition:box-shadow .15s,transform .05s}
.ov-kpi:hover{box-shadow:0 4px 14px #003B7040}.ov-kpi:active{transform:translateY(1px)}.ov-kpi.warn{border-top-color:#c62828}
.ov-kpi .t{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--mut);text-transform:uppercase;letter-spacing:.04em;font-weight:600}
.ov-kpi .t svg{color:var(--bp-blue)}.ov-kpi b{font-size:26px;line-height:1.1}.ov-kpi small{color:var(--mut)}
.ov-sk{display:block;height:26px;width:60%;border-radius:6px;background:linear-gradient(90deg,var(--surface-2),var(--bp-blue-l),var(--surface-2));background-size:200% 100%;animation:ov-sh 1.2s linear infinite}
@keyframes ov-sh{to{background-position:-200% 0}}
.ov-h{display:flex;align-items:center;gap:8px;margin:0 0 10px}.ov-h h3{margin:0;flex:1}.ov-h svg{color:var(--bp-blue)}
.ov-list{list-style:none;margin:0;padding:0}.ov-list li{display:flex;gap:10px;align-items:flex-start;justify-content:space-between;padding:9px 0;border-bottom:1px solid var(--line)}
.ov-list li:last-child{border-bottom:0}.ov-list .m{min-width:0;overflow-wrap:anywhere}.ov-list .m small{display:block;color:var(--mut)}
.ov-st{display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--line)}.ov-st:last-child{border-bottom:0}.ov-st span.l{flex:1}
.ov-dot{width:10px;height:10px;border-radius:50%;flex:none;background:var(--bp-blue)}.ov-dot.bad{background:#c62828}.ov-dot.na{background:#A9C0D8}.ov-dot.load{background:var(--bp-yellow)}
.ov-nav{display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(210px,1fr))}
.ov-nav button{display:flex;align-items:center;gap:10px;text-align:left;width:100%;min-height:48px;padding:10px 12px;background:#fff;border:1px solid var(--line);border-radius:10px;font:inherit;color:var(--ink);cursor:pointer}
.ov-nav button:hover:not(:disabled){background:var(--bp-blue-l);border-color:var(--bp-blue)}.ov-nav button:disabled{opacity:.5;cursor:not-allowed}.ov-nav svg{color:var(--bp-blue)}.ov-nav .x{flex:1;min-width:0}.ov-nav small{display:block;color:var(--mut)}
.ov-msg{color:var(--mut);font-size:13px;margin:6px 0}.ov-err{background:#fdecec;color:#8f1d1d;border-left:4px solid #c62828;border-radius:10px;padding:8px 12px;font-size:13px;margin:6px 0}
.ov-sum{display:flex;gap:16px;flex-wrap:wrap;margin-bottom:6px}.ov-sum div{font-size:12px;color:var(--mut)}.ov-sum b{display:block;font-size:18px;color:var(--ink)}
.ov-seg{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 8px}.ov-seg button{min-height:34px;padding:4px 12px;border-radius:99px;border:1px solid var(--bp-blue);background:#fff;font:inherit;font-size:12px;font-weight:600;color:var(--ink);cursor:pointer}.ov-seg button.on{background:var(--bp-yellow);border-color:var(--bp-yellow-d)}
@media(max-width:760px){.ov-kpis{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.ov-kpi{padding:12px}.ov-kpi b{font-size:22px}.ov-nav{grid-template-columns:1fr}}`;
function Retry({s,on}:{s:S<any>;on:()=>void}){return <div className="ov-err" role="alert">Could not load: {s.e} <a href="#" onClick={e=>{e.preventDefault();on()}}>Retry</a></div>}
function Box({s,on,empty,children}:{s:S<any>;on:()=>void;empty?:string;children:(v:any)=>ReactNode}){
 if(s.st==='load')return <><span className="ov-sk"/><br/><span className="ov-sk" style={{width:'85%'}}/></>;
 if(s.st==='deny')return <p className="ov-msg"><Lock size={13} style={{verticalAlign:'-2px'}}/> Your account does not have access to this information.</p>;
 if(s.st==='err')return <Retry s={s} on={on}/>;
 const v=s.v;if(empty&&Array.isArray(v)&&!v.length)return <p className="ov-msg">{empty}</p>;return <>{children(v)}</>}
function Kpi({icon,label,s,pick,hint,bad,go}:{icon:ReactNode;label:string;s:S<any>;pick:(v:any)=>any;hint?:string;bad?:boolean;go:()=>void}){
 const val=s.st==='ok'?pick(s.v):null;
 return <button className={'ov-kpi'+(bad&&Number(val)>0?' warn':'')} onClick={go} aria-label={'Open '+label}><span className="t">{icon}{label}</span>
  {s.st==='load'?<span className="ov-sk"/>:s.st==='ok'?<b>{num(val)}</b>:<b style={{fontSize:14,color:'var(--mut)'}}>{s.st==='deny'?'No access':'Unavailable'}</b>}<small>{s.st==='err'?'Could not load. Tap to open section':hint||'View details'}</small></button>}
const SERIES:Record<string,[string,string]>={logins:['Sign-ins','logins'],failed:['Failed sign-ins','failed'],alerts:['Security alerts','alerts'],adminActions:['Admin actions','adminActions'],newAccounts:['New accounts','newAccounts']};
export default function AdminOverview({u,go}:{u:User;go:(tab:string)=>void}){
 const P=(k:string)=>D.can(u,k);
 const [stats,setStats]=useState<S<any>>({st:'load'}),[act,setAct]=useState<S<any[]>>({st:'load'}),[pendL,setPendL]=useState<S<any[]>>({st:'load'}),[ev,setEv]=useState<S<any[]>>({st:'load'}),[al,setAl]=useState<S<any[]>>({st:'load'}),[aud,setAud]=useState<S<any[]>>({st:'load'});
 const [stamp,setStamp]=useState<number|null>(null),[busy,setBusy]=useState(false),[live,setLive]=useState<'connecting'|'live'|'down'>('connecting'),[ser,setSer]=useState('logins'),[exp,setExp]=useState<number|null>(null);
 const L=<T,>(set:(s:S<T>)=>void,perm:string,f:()=>Promise<T>)=>P(perm)?run(f).then(set):Promise.resolve(set({st:'deny'}));
 const lStats=()=>run(()=>rpc('admin_overview_stats')).then(setStats);
 const lAct=()=>(P('platform.security')||P('platform.accounts'))?run(()=>rpc('admin_overview_activity',{p_days:7})).then(setAct):Promise.resolve(setAct({st:'deny'}));
 const lPend=()=>L(setPendL,'platform.recovery',()=>rowsOf(supabase.from('password_recovery_requests').select('id,user_code_entered,request_type,requested_at,profiles(full_name,role)').eq('status','PENDING').order('requested_at',{ascending:true}).limit(5)));
 const lEv=()=>L(setEv,'platform.security',()=>rowsOf(supabase.from('security_events').select('id,created_at,event,severity,user_code').order('id',{ascending:false}).limit(8)));
 const lAl=()=>L(setAl,'platform.security',()=>rowsOf(supabase.from('security_events').select('id,created_at,event,severity,user_code').in('severity',['warn','critical']).gte('created_at',iso(Date.now()-7*DAY)).order('id',{ascending:false}).limit(6)));
 const lAud=()=>L(setAud,'platform.accounts',()=>rowsOf(supabase.from('account_audit').select('id,created_at,actor_code,action,target_code').order('id',{ascending:false}).limit(8)));
 // one refresh at a time; a request that arrives mid-flight triggers exactly one more pass
 const flight=useRef(false),again=useRef(false);
 const all=useCallback(async()=>{if(flight.current){again.current=true;return}flight.current=true;setBusy(true);
  try{do{again.current=false;await Promise.all([lStats(),lAct(),lPend(),lEv(),lAl(),lAud(),supabase.auth.getSession().then(({data})=>setExp(data.session?.expires_at??null)).catch(()=>{})]);setStamp(Date.now())}while(again.current)}finally{flight.current=false;setBusy(false)}},[u.uid]);
 useEffect(()=>{all()},[all]);
 useEffect(()=>{ // realtime: any change to accounts, security events, admin actions or recovery requests re-reads the cards
  let t:any;const kick=()=>{clearTimeout(t);t=setTimeout(()=>{all()},600)};
  let c=supabase.channel('bp-admin-overview-'+u.uid);
  ['profiles','security_events','account_audit','password_recovery_requests'].forEach(tb=>{c=c.on('postgres_changes',{event:'*',schema:'public',table:tb},kick)});
  c.subscribe((s:string)=>{setLive(s==='SUBSCRIBED'?'live':s==='CLOSED'||s==='CHANNEL_ERROR'||s==='TIMED_OUT'?'down':'connecting')});
  const poll=setInterval(()=>{if(!document.hidden)all()},30000);
  const vis=()=>{if(!document.hidden)all()};document.addEventListener('visibilitychange',vis);window.addEventListener('online',vis);
  return()=>{clearTimeout(t);clearInterval(poll);document.removeEventListener('visibilitychange',vis);window.removeEventListener('online',vis);supabase.removeChannel(c)}},[all,u.uid]);
 const acc=part(stats,'accounts'),apr=part(stats,'approvals'),sec=part(stats,'security');
 const A=acc.st==='ok'?acc.v:null,Z=sec.st==='ok'?sec.v:null;
 const days:any[]=act.st==='ok'?act.v||[]:[];
 const avail=Object.keys(SERIES).filter(k=>days.some(d=>k in d));
 const cur=avail.includes(ser)?ser:avail[0];
 const chart=days.map(d=>({name:new Date(d.day+'T00:00:00').toLocaleDateString('en-IN',{day:'numeric',month:'short'}),value:d[cur]??0}));
 const sum=(k:string)=>days.reduce((a,d)=>a+(d[k]||0),0);
 // System status: measured facts only
 const skew=stats.st==='ok'&&stats.v.serverTime?Math.abs(Date.now()-new Date(stats.v.serverTime).getTime()):null;
 const chk=(l:string,s:S<any>,okTxt:string)=>({l,state:s.st==='load'?'load':s.st==='ok'?'ok':s.st==='deny'?'na':'bad',txt:s.st==='ok'?okTxt:s.st==='deny'?'No access':s.st==='load'?'Checking…':'Failing: '+s.e});
 const status=[
  {l:'Supabase connection',state:configured?'ok':'bad',txt:configured?'Configured':'Not configured'},
  {l:'Database',state:stats.st==='load'?'load':stats.st==='err'?'bad':'ok',txt:stats.st==='load'?'Checking…':stats.st==='err'?'Unreachable: '+stats.e:'Responding'+(stats.ms!=null?' · '+stats.ms+' ms':'')},
  {l:'Live updates',state:live==='live'?'ok':live==='connecting'?'load':'bad',txt:live==='live'?'Realtime connected':live==='connecting'?'Connecting…':'Offline, refreshing every 30 s'},
  {l:'Two-step verification',state:u.aal==='aal2'?'ok':'bad',txt:u.aal==='aal2'?'Verified (aal2)':'Not verified'},
  {l:'Admin session',state:exp==null?'load':exp*1000>Date.now()?'ok':'bad',txt:exp==null?'Checking…':exp*1000>Date.now()?'Valid until '+when(iso(exp*1000)):'Expired'},
  {l:'Device clock vs server',state:skew==null?'load':skew>300000?'bad':'ok',txt:skew==null?'Checking…':skew>300000?'Differs by '+Math.round(skew/60000)+' min':'In sync'},
  chk('Security events',ev,'Readable'),chk('Recovery requests',pendL,'Readable'),chk('Audit log',aud,'Readable'),
  ...(Z?[{l:'Last security event',state:'ok',txt:Z.lastEventAt?when(Z.lastEventAt):'None recorded yet'}]:[])];
 const bad=status.filter(x=>x.state==='bad').length,loading=status.some(x=>x.state==='load');
 const NAV:[string,string,string,ReactNode,string][]=[['users','Users & accounts','Create, edit, activate, deactivate',<Users size={20}/>,'platform.accounts'],['recovery','Password recovery','Approve or reject requests',<KeyRound size={20}/>,'platform.recovery'],['roles','Roles & permissions','Role defaults and locks',<Lock size={20}/>,'platform.permissions'],['security','Security monitoring','Events, logins, sessions',<ShieldAlert size={20}/>,'platform.security'],['audit','Audit log','Append-only admin history',<ScrollText size={20}/>,'platform.accounts'],['me','My security','Recovery codes',<UserCheck size={20}/>,''],['import','Import accounts','Bulk account import',<Upload size={20}/>,'platform.accounts']];
 return <><style>{CSS}</style>
  <div className="row" style={{margin:'0 0 12px'}}><div style={{flex:'1 1 240px'}}><h2 style={{margin:0}}>Overview</h2><small style={{color:'var(--mut)'}}>{stamp?'Updated '+when(iso(stamp)):'Loading live data…'} · <Radio size={12} style={{verticalAlign:'-1px'}}/> {live==='live'?'live':live==='connecting'?'connecting':'auto-refresh'}</small></div><button className="btn alt" disabled={busy} onClick={all}><RefreshCw size={16}/>{busy?'Refreshing…':'Refresh'}</button></div>
  <div className="ov-kpis">
   <Kpi icon={<Users size={16}/>} label="Total users" s={acc} pick={v=>v.total} hint={A?num(A.removed)+' deleted / removed'+(A.created7d?' · '+num(A.created7d)+' new this week':''):undefined} go={()=>go('users')}/>
   <Kpi icon={<UserCheck size={16}/>} label="Active users" s={acc} pick={v=>v.active} hint="Enabled accounts" go={()=>go('users')}/>
   <Kpi icon={<UserX size={16}/>} label="Disabled users" s={acc} pick={v=>v.disabled} bad hint="Deactivated accounts" go={()=>go('users')}/>
   <Kpi icon={<Hourglass size={16}/>} label="Pending approvals" s={apr} pick={v=>v.pending} bad hint={apr.st==='ok'&&apr.v.oldestAt?'Oldest '+when(apr.v.oldestAt):'Password recovery requests'} go={()=>go('recovery')}/>
   <Kpi icon={<ShieldAlert size={16}/>} label="Security alerts (7 d)" s={sec} pick={v=>v.alerts7d} bad hint={Z?num(Z.critical7d)+' critical':'Warning and critical events'} go={()=>go('security')}/>
   <Kpi icon={<MonitorSmartphone size={16}/>} label="Active sessions" s={sec} pick={v=>v.validSessions} hint="Valid, unexpired sessions" go={()=>go('security')}/>
  </div>
  <div className="grid2">
   <div className="card"><div className="ov-h"><Activity size={18}/><h3>Activity summary (7 days)</h3></div>
    <Box s={act} on={lAct}>{()=>!avail.length?<p className="ov-msg">No data available.</p>:<><div className="ov-sum">{avail.map(k=><div key={k}><b>{num(sum(k))}</b>{SERIES[k][0].toLowerCase()}</div>)}</div>
     <div className="ov-seg" role="tablist">{avail.map(k=><button key={k} role="tab" aria-selected={k===cur} className={k===cur?'on':''} onClick={()=>setSer(k)}>{SERIES[k][0]}</button>)}</div>
     {sum(cur)===0?<p className="ov-msg">No {SERIES[cur][0].toLowerCase()} recorded in the last 7 days.</p>:<Ch kind="bar" data={chart} height={210} decimals={false}/>}</>}</Box></div>
   <div className="card"><div className="ov-h"><Server size={18}/><h3>System status</h3>{!loading&&<span className={'pill '+(bad?'r':'g')}>{bad?bad+' issue'+(bad>1?'s':''):'All checks passing'}</span>}</div>
    {status.map(x=><div key={x.l} className="ov-st"><i className={'ov-dot '+(x.state==='ok'?'':x.state)}/><span className="l">{x.l}</span><small style={{color:'var(--mut)',textAlign:'right',overflowWrap:'anywhere'}}>{x.txt}</small></div>)}</div>
  </div>
  <div className="grid2">
   <div className="card"><div className="ov-h"><Hourglass size={18}/><h3>Pending approvals</h3><button className="btn alt" style={{minHeight:34,padding:'4px 12px'}} onClick={()=>go('recovery')}>Review</button></div>
    <Box s={pendL} on={lPend} empty="No requests are waiting for approval.">{v=><ul className="ov-list">{v.map((x:any)=>{const p=Array.isArray(x.profiles)?x.profiles[0]:x.profiles;return <li key={x.id}><div className="m"><b>{x.user_code_entered}</b>{p?.full_name?' · '+p.full_name:''}<small>{nice(x.request_type)}{p?.role?' · '+p.role:''} · {when(x.requested_at)}</small></div><span className="pill">pending</span></li>})}</ul>}</Box></div>
   <div className="card"><div className="ov-h"><AlertTriangle size={18}/><h3>Security alerts</h3><button className="btn alt" style={{minHeight:34,padding:'4px 12px'}} onClick={()=>go('security')}>Open</button></div>
    <Box s={al} on={lAl} empty="No warning or critical security events in the last 7 days.">{v=><ul className="ov-list">{v.map((x:any)=><li key={x.id}><div className="m">{nice(x.event)}<small>{x.user_code||'-'} · {when(x.created_at)}</small></div><span className={'pill '+sevPill(x.severity)}>{x.severity}</span></li>)}</ul>}</Box></div>
  </div>
  <div className="grid2">
   <div className="card"><div className="ov-h"><Activity size={18}/><h3>Recent activities</h3><button className="btn alt" style={{minHeight:34,padding:'4px 12px'}} onClick={()=>go('security')}>Open</button></div>
    <Box s={ev} on={lEv} empty="No security activity recorded yet.">{v=><ul className="ov-list">{v.map((x:any)=><li key={x.id}><div className="m">{nice(x.event)}<small>{x.user_code||'system'} · {when(x.created_at)}</small></div><span className={'pill '+sevPill(x.severity)}>{x.severity}</span></li>)}</ul>}</Box></div>
   <div className="card"><div className="ov-h"><History size={18}/><h3>Recent admin actions</h3><button className="btn alt" style={{minHeight:34,padding:'4px 12px'}} onClick={()=>go('audit')}>Open</button></div>
    <Box s={aud} on={lAud} empty="No administrator actions recorded yet.">{v=><ul className="ov-list">{v.map((x:any)=><li key={x.id}><div className="m">{x.action}<small>by {x.actor_code||'system'}{x.target_code?' → '+x.target_code:''} · {when(x.created_at)}</small></div></li>)}</ul>}</Box></div>
  </div>
  <div className="card"><div className="ov-h"><Users size={18}/><h3>Important statistics</h3></div>
   <Box s={acc.st==='ok'||sec.st==='ok'?{st:'ok',v:1}:acc.st==='load'||sec.st==='load'?{st:'load'}:acc.st==='err'?acc:sec} on={all}>{()=><ul className="ov-list">
    {A&&<><li><div className="m">Awaiting first-time setup</div><b>{num(A.pendingSetup)}</b></li>{Object.entries(A.byRole||{}).sort().map(([r,n])=><li key={r}><div className="m">Active {r.toLowerCase()} accounts</div><b>{num(n)}</b></li>)}</>}
    {Z&&<><li><div className="m">Sign-ins (24 h)</div><b>{num(Z.logins24h)}</b></li><li><div className="m">Failed sign-ins (24 h)</div><b style={{color:Z.failed24h>0?'var(--warn)':undefined}}>{num(Z.failed24h)}</b></li><li><div className="m">Critical events (7 days)</div><b style={{color:Z.critical7d>0?'var(--warn)':undefined}}>{num(Z.critical7d)}</b></li></>}
   </ul>}</Box></div>
  <div className="card"><div className="ov-h"><ChevronRight size={18}/><h3>Quick navigation</h3></div>
   <div className="ov-nav">{NAV.map(([k,l,d,ic,perm])=>{const ok=!perm||P(perm);return <button key={k} disabled={!ok} title={ok?undefined:'Your account does not have access to this section'} onClick={()=>go(k)}>{ic}<span className="x">{l}<small>{ok?d:'No access'}</small></span><ChevronRight size={16}/></button>})}</div></div>
 </>}
