// System Health Monitor (Admin Dashboard). Everything shown is measured right now: the server runs the checks (Edge Function system-health,
// MFA-verified Admin with platform.security) and this browser adds three of its own. No key, secret, URL, version or raw error text exists in the data it receives.
import {useCallback,useEffect,useRef,useState} from 'react';
import {supabase,fn} from './api';

type St='ok'|'warn'|'down';
type Check={key:string;group:string;label:string;status:St;ms:number|null;note:string;critical:boolean};
type Run={overall:'OK'|'DEGRADED'|'DOWN';ranAt:string;durationMs:number;saved:boolean;checks:Check[];summary:any};
type Bro={label:string;status:St;ms:number|null;note:string};

const when=(s?:string|null)=>s?new Date(s).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'medium'}):'-';
const bytes=(n:any)=>n==null?'-':n<1048576?(n/1024).toFixed(1)+' KB':n<1073741824?(n/1048576).toFixed(1)+' MB':(n/1073741824).toFixed(2)+' GB';
const num=(n:any)=>Number(n??0).toLocaleString('en-IN');
const nice=(s:string)=>String(s||'').replace(/_/g,' ');
const ago=(s:string|null|undefined,now:number)=>{if(!s)return'';const d=Math.max(0,Math.round((now-new Date(s).getTime())/1000));return d<5?'just now':d<60?d+' seconds ago':d<3600?Math.floor(d/60)+' min ago':d<86400?Math.floor(d/3600)+' h ago':Math.floor(d/86400)+' days ago'};
const RANK:Record<St,number>={ok:0,warn:1,down:2};
const worst=(l:{status:St}[]):St|null=>l.length?l.reduce<St>((a,c)=>RANK[c.status]>RANK[a]?c.status:a,'ok'):null;
const WORD:Record<St,string>={ok:'OK',warn:'Warning',down:'Down'},MARK:Record<St,string>={ok:'✓',warn:'!',down:'✕'};
const OV:Record<Run['overall'],{st:St;title:string}>={OK:{st:'ok',title:'All systems operational'},DEGRADED:{st:'warn',title:'Some systems need attention'},DOWN:{st:'down',title:'A critical system is down'}};

const CSS=`
.sh-banner{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.sh-dot{width:18px;height:18px;border-radius:50%;flex:none;background:#9aa8b3}.sh-dot.st-ok{background:var(--bp-blue)}.sh-dot.st-warn{background:var(--bp-yellow-d)}.sh-dot.st-down{background:#c62828}
.sh-banner h2{margin:0;font-size:20px}.sh-banner .sp{flex:1;min-width:120px}.sh-banner small{color:var(--mut)}
.sh-cards{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));margin-bottom:16px}
.sh-card{background:#fff;border:1px solid var(--line);border-top:3px solid var(--bp-yellow);border-radius:var(--r);padding:14px;display:flex;flex-direction:column;gap:6px}
.sh-card.st-ok{border-top-color:var(--bp-blue)}.sh-card.st-warn{border-top-color:var(--bp-yellow-d)}.sh-card.st-down{border-top-color:#c62828}
.sh-card .t{font-size:12px;color:var(--mut);text-transform:uppercase;letter-spacing:.04em;font-weight:600}
.sh-card b{font-size:20px;line-height:1.2;overflow-wrap:anywhere}.sh-card small{color:var(--mut);overflow-wrap:anywhere}
.pill.w{background:var(--bp-yellow-l);color:var(--warn)}
.sh-h{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:0 0 8px}.sh-h h3{margin:0;flex:1}
.sh-n td{white-space:normal;overflow-wrap:anywhere}
.sh-kv{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));margin:6px 0 12px}
.sh-kv div{background:var(--surface-2);border-radius:10px;padding:8px 12px}.sh-kv span{display:block;font-size:11px;color:var(--mut);text-transform:uppercase;letter-spacing:.04em;font-weight:600}.sh-kv b{font-size:18px}
.sh-auto{display:inline-flex;align-items:center;gap:6px;margin:0;font-size:13px;color:var(--ink);font-weight:500}.sh-auto input{width:auto;margin:0}
`;
const Pill=({s,children}:{s:St|null;children?:any})=>s?<span className={'pill '+(s==='ok'?'g':s==='down'?'r':'w')}>{MARK[s]} {children??WORD[s]}</span>:<span className="pill">-</span>;
const sc=(s:string|null|undefined)=>s?'st-'+s:'';
const ms=(v:number|null|undefined)=>v==null?'-':v+' ms';

/** Three checks made by this browser itself, so a problem is still visible when the server-side check cannot run. */
async function browserChecks():Promise<Bro[]>{
 const out:Bro[]=[];const t=()=>performance.now();
 out.push({label:'Internet connection',status:navigator.onLine?'ok':'down',ms:null,note:navigator.onLine?'This device reports it is online.':'This device reports it is offline.'});
 let t0=t();
 try{const r:any=await supabase.auth.getUser(),d=Math.round(t()-t0),code=r.error?.status;
  out.push(!r.error&&r.data?.user?{label:'Authentication service',status:d>3000?'warn':'ok',ms:d,note:d>3000?'Answered, but slowly.':'Answered and accepted your session.'}
   :code&&code<500?{label:'Authentication service',status:'warn',ms:d,note:'Answered, but your session is no longer valid. Sign in again.'}
   :{label:'Authentication service',status:'down',ms:d,note:'Could not be reached from this browser.'})}
 catch{out.push({label:'Authentication service',status:'down',ms:Math.round(t()-t0),note:'Could not be reached from this browser.'})}
 t0=t();
 try{const r:any=await supabase.from('permissions').select('key').limit(1),d=Math.round(t()-t0);
  out.push(!r.error||(r.status&&r.status<500)?{label:'Data API',status:d>3000?'warn':'ok',ms:d,note:d>3000?'Answered, but slowly.':'Answered a request.'}:{label:'Data API',status:'down',ms:d,note:'Could not be reached from this browser.'})}
 catch{out.push({label:'Data API',status:'down',ms:Math.round(t()-t0),note:'Could not be reached from this browser.'})}
 return out}

export default function SystemHealth(){
 const [run,setRun]=useState<Run|null>(null),[bro,setBro]=useState<Bro[]|null>(null),[err,setErr]=useState(''),[denied,setDenied]=useState(''),[busy,setBusy]=useState(false),[auto,setAuto]=useState(false),[now,setNow]=useState(Date.now());
 const lock=useRef(false),alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[]);
 useEffect(()=>{const id=setInterval(()=>setNow(Date.now()),15000);return()=>clearInterval(id)},[]);
 const refresh=useCallback(async()=>{
  if(lock.current)return;lock.current=true;setBusy(true);
  const [b,s]=await Promise.allSettled([browserChecks(),fn<Run>('system-health',{action:'run'},{timeout:45000})]);
  if(!alive.current)return;
  if(b.status==='fulfilled')setBro(b.value);
  if(s.status==='fulfilled'){setRun(s.value);setErr('');setDenied('')}
  else{const e:any=s.reason;if(e?.code==='FORBIDDEN'||e?.code==='MFA_REQUIRED')setDenied(e.message);else setErr(e?.message||'The server check could not run.')}
  setNow(Date.now());lock.current=false;setBusy(false)},[]);
 useEffect(()=>{refresh()},[refresh]);
 useEffect(()=>{if(!auto)return;const id=setInterval(()=>{if(document.visibilityState==='visible')refresh()},60000);return()=>clearInterval(id)},[auto,refresh]);

 if(denied)return <div className="card"><h3>Not authorized</h3><p>{denied} The System Health Monitor is available to Admins who hold the security monitoring permission and have signed in with two-step verification.</p></div>;

 const checks=run?.checks||[],sum=run?.summary,by=(g:string)=>checks.filter(c=>c.group===g);
 const sup=by('supabase'),dbc=by('database'),aut=by('auth'),fns=by('functions');
 const authAll=[...aut,...(bro||[]).filter(x=>x.label==='Authentication service')];
 const fnUp=fns.filter(c=>c.status==='ok').length,problems=checks.filter(c=>c.status!=='ok').length;
 const ov=run?OV[run.overall]:null;
 const ok=sum?.lastHealthy,lc=sum?.lastCheck;
 const Rows=({list}:{list:Check[]})=><div className="scroll"><table className="sh-n"><thead><tr><th>Check</th><th>Status</th><th>Time</th><th>Details</th></tr></thead><tbody>
  {list.map(c=><tr key={c.key}><td><b>{c.label}</b>{c.group==='functions'&&<><br/><small style={{color:'var(--mut)'}}>{c.key}</small></>}</td><td><Pill s={c.status}/></td><td>{ms(c.ms)}</td><td>{c.note}</td></tr>)}</tbody></table></div>;

 return <><style>{CSS}</style>
  <div className="card"><div className="sh-banner" role="status" aria-live="polite">
    <span className={'sh-dot '+sc(ov?.st||(err?'down':''))} aria-hidden="true"/>
    <div><h2>{busy&&!run?'Checking…':ov?ov.title:err?'The health check could not run':'Checking…'}</h2>
     <small>{run?<>Checked {when(run.ranAt)} ({ago(run.ranAt,now)}) in {run.durationMs} ms{problems?` · ${problems} check${problems>1?'s':''} need attention`:''}{!run.saved&&' · result could not be saved'}</>:'Running every check against your live Supabase project.'}</small></div>
    <span className="sp"/>
    <label className="sh-auto"><input type="checkbox" checked={auto} onChange={e=>setAuto(e.target.checked)}/>Auto-refresh every 60 s</label>
    <button className="btn" disabled={busy} onClick={refresh}>{busy?'Checking…':'Refresh now'}</button></div>
   {err&&<div className="err" role="alert">{err}{run&&' The results below are from the previous check.'}</div>}</div>

  <div className="sh-cards" aria-label="Status summary">
   <div className={'sh-card '+sc(worst(sup))}><span className="t">Supabase connection</span><b>{run?<Pill s={worst(sup)}/>:'…'}</b>{sup.map(c=><small key={c.key}>{c.label}: {c.status==='ok'?'OK':c.note}{c.ms!=null&&c.status==='ok'?` (${c.ms} ms)`:''}</small>)}</div>
   <div className={'sh-card '+sc(worst(dbc))}><span className="t">Database connectivity</span><b>{run?<Pill s={worst(dbc)}/>:'…'}</b>{dbc.filter(c=>c.status!=='ok').map(c=><small key={c.key}>{c.label}: {c.note}</small>)}{run&&!dbc.some(c=>c.status!=='ok')&&<small>Query {ms(dbc.find(c=>c.key==='db-read')?.ms)} · write {ms(dbc.find(c=>c.key==='db-write')?.ms)}</small>}</div>
   <div className={'sh-card '+sc(worst(fns))}><span className="t">Edge Functions</span><b>{run?`${fnUp} of ${fns.length} available`:'…'}</b>{run&&<span><Pill s={worst(fns)}/></span>}{fns.filter(c=>c.status!=='ok').slice(0,4).map(c=><small key={c.key}>{c.key}: {c.status==='down'?'down':'warning'}</small>)}</div>
   <div className={'sh-card '+sc(worst(authAll))}><span className="t">Authentication service</span><b>{run?<Pill s={worst(authAll)}/>:'…'}</b>{authAll.filter(c=>c.status!=='ok').map((c:any,i)=><small key={i}>{c.label}: {c.note}</small>)}{run&&!authAll.some(c=>c.status!=='ok')&&<small>Service healthy · server key accepted</small>}</div>
   <div className={'sh-card '+(ok?'st-ok':run?'st-warn':'')}><span className="t">Last successful health check</span><b>{ok?ago(ok.at,now):run?'None yet':'…'}</b><small>{ok?`${when(ok.at)} by ${ok.by||'-'}`:'No check has passed completely yet.'}</small>{lc&&lc.status!=='OK'&&<small>Latest check: {lc.status==='DOWN'?'Down':'Degraded'}, {ago(lc.at,now)}</small>}</div>
  </div>

  {run&&<>
   <div className="card"><div className="sh-h"><h3>Supabase connection and database</h3></div><Rows list={[...sup,...dbc]}/></div>
   <div className="card"><div className="sh-h"><h3>Authentication service</h3></div><Rows list={aut}/></div>
   <div className="card"><div className="sh-h"><h3>Edge Functions</h3><Pill s={worst(fns)}>{fnUp} of {fns.length} available</Pill></div>
    <p style={{fontSize:13,color:'var(--mut)'}}>Each function is asked to start and answer a harmless preflight request. Nothing is executed and no data is read or changed.</p><Rows list={fns}/></div></>}

  <div className="card"><div className="sh-h"><h3>Checked from this browser</h3></div>
   {!bro?<p>Checking…</p>:<div className="scroll"><table className="sh-n"><thead><tr><th>Check</th><th>Status</th><th>Time</th><th>Details</th></tr></thead><tbody>
    {bro.map(c=><tr key={c.label}><td><b>{c.label}</b></td><td><Pill s={c.status}/></td><td>{ms(c.ms)}</td><td>{c.note}</td></tr>)}</tbody></table></div>}
   <p style={{fontSize:12,color:'var(--mut)'}}>These run in your browser, independent of the server check above, so a problem is still visible if the server check cannot run.</p></div>

  <div className="card"><div className="sh-h"><h3>Recent errors and failures</h3></div>
   {!sum?<p style={{color:'var(--mut)'}}>{busy?'Loading…':'Not available until a check has run.'}</p>:<>
    <div className="sh-kv"><div><span>Server errors (24 h)</span><b>{num(sum.errors.last24h)}</b></div><div><span>Server errors (7 days)</span><b>{num(sum.errors.last7d)}</b></div>
     <div><span>Failed sign-ins (24 h)</span><b>{num(sum.security.failedSignIns24h)}</b></div><div><span>Security alerts (7 days)</span><b>{num(sum.security.alerts7d)}</b></div></div>
    <b>Server errors</b>
    {sum.errors.recent.length?<div className="scroll"><table><thead><tr><th>Time</th><th>Function</th><th>Code</th><th>HTTP</th></tr></thead><tbody>{sum.errors.recent.map((e:any)=><tr key={e.id}><td>{when(e.at)}</td><td>{e.source}</td><td>{e.code}</td><td>{e.status}</td></tr>)}</tbody></table></div>
     :<p style={{color:'var(--mut)'}}>No server errors recorded in the last 30 days.</p>}
    {sum.errors.bySource.length>0&&<p style={{fontSize:13}}>Most affected (7 days): {sum.errors.bySource.map((s:any)=>`${s.source} (${s.count})`).join(', ')}</p>}
    <p style={{fontSize:12,color:'var(--mut)'}}>A server error is a request that an Edge Function could not complete (HTTP 5xx). Only the function name, error code and status are kept, for 30 days. Each function records its errors once it has been redeployed with this update.</p>
    <b>Security alerts (warning and critical, last 7 days)</b>
    {sum.security.recent.length?<div className="scroll"><table><thead><tr><th>Time</th><th>Event</th><th>Severity</th></tr></thead><tbody>{sum.security.recent.map((e:any)=><tr key={e.id}><td>{when(e.at)}</td><td>{nice(e.event)}</td><td><span className={'pill '+(e.severity==='critical'?'r':'w')}>{e.severity}</span></td></tr>)}</tbody></table></div>
     :<p style={{color:'var(--mut)'}}>No warning or critical security events in the last 7 days.</p>}
    <p style={{fontSize:12,color:'var(--mut)'}}>Details, user IDs and network identifiers are in Security monitoring.</p></>}</div>

  {sum&&<div className="card"><div className="sh-h"><h3>Health check history</h3></div>
   {sum.history.length?<div className="scroll"><table><thead><tr><th>Time</th><th>Result</th><th>Duration</th></tr></thead><tbody>{sum.history.map((h:any)=><tr key={h.id}><td>{when(h.at)}</td><td><Pill s={h.status==='OK'?'ok':h.status==='DOWN'?'down':'warn'}>{h.status==='OK'?'OK':h.status==='DOWN'?'Down':'Degraded'}</Pill></td><td>{h.ms} ms</td></tr>)}</tbody></table></div>:<p style={{color:'var(--mut)'}}>No checks stored yet.</p>}
   <p style={{fontSize:12,color:'var(--mut)'}}>Each refresh is stored. The newest 500 are kept.</p>
   <div className="sh-kv"><div><span>Database size</span><b>{bytes(sum.storage.databaseBytes)}</b></div><div><span>Backup copies kept</span><b>{num(sum.storage.backupCopies)}</b></div><div><span>Backup copies size</span><b>{bytes(sum.storage.backupBytes)}</b></div></div>
   <p style={{fontSize:12,color:'var(--mut)'}}>Backup copies are kept in this database and never deleted automatically. Watch the size against your Supabase plan.</p></div>}
 </>}
