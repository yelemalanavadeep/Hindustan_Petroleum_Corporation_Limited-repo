// Session management screens: my sessions (everyone), all accounts' sessions (Admins), one account's sessions (account managers).
// The browser only DISPLAYS and asks: every revocation is performed and authorised on the server (auth-session / admin-accounts Edge Functions),
// which also demands a fresh authenticator code (accounts with two-step verification) or the password (all others).
import {useState,useEffect,useCallback,ReactNode} from 'react';
import {Monitor,Smartphone,Tablet,Bot,HelpCircle,ShieldAlert,ShieldCheck} from 'lucide-react';
import {supabase,fn} from './api';import * as Auth from './auth.js';import {User} from './db';
const when=(s?:string|number|null)=>s?new Date(s).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}):'-';
const ago=(s?:string|null)=>{if(!s)return '-';const m=Math.round((Date.now()-new Date(s).getTime())/60000);return m<1?'just now':m<60?m+' min ago':m<1440?Math.round(m/60)+' h ago':Math.round(m/1440)+' d ago'};
const REASON:Record<string,string>={logout:'Signed out',revoked_by_user:'Ended by the account owner',revoked_others:'Ended by "sign out other sessions"',revoked_by_admin:'Ended by an administrator',revoked_all_by_admin:'Signed out everywhere by an administrator',password_changed:'Password was changed',account_security:'Ended by an account security change',expired:'Expired'};
const EVENT:Record<string,string>={suspicious_session:'Suspicious sign-in',session_new_device:'Sign-in from a new device or network',session_revoked:'Session ended',sessions_revoked:'Sessions ended',login_failed:'Failed sign-in',login_throttled:'Sign-in blocked (too many attempts)',password_changed:'Password changed',mfa_reset_by_admin:'Authenticator reset by an administrator',mfa_recovered:'Authenticator recovered',session_stepup_failed:'Wrong password when confirming a session change'};
const ICON:Record<string,any>={desktop:Monitor,mobile:Smartphone,tablet:Tablet,bot:Bot,unknown:HelpCircle};
const lvl=(l:string)=>l==='critical'||l==='warn'?'r':'';
function Modal({children}:{children:ReactNode}){return <div role="dialog" aria-modal="true" style={{position:'fixed',inset:0,background:'#10212b8c',display:'grid',placeItems:'center',zIndex:60,overflow:'auto'}}><div className="card" style={{width:'min(920px,96vw)',marginBottom:0,maxHeight:'92vh',overflow:'auto'}}>{children}</div></div>}

/** Asks for the proof the server demanded, then retries. totp = authenticator code; password = account password. */
export function StepUp({mode,what,onSubmit,onClose}:{mode:'totp'|'password';what:string;onSubmit:(p:{password?:string})=>Promise<void>;onClose:()=>void}){
 const [v,setV]=useState(''),[e,setE]=useState(''),[b,setB]=useState(false);
 const go=async(ev:any)=>{ev.preventDefault();setE('');setB(true);
  try{
   if(mode==='totp'){const f=await supabase.auth.mfa.listFactors();if(f.error)throw f.error;const t=(f.data?.totp||[]).find((x:any)=>x.status==='verified');if(!t)throw new Error('No authenticator app is set up for this account.');
    const c=await supabase.auth.mfa.challengeAndVerify({factorId:t.id,code:v.trim()});if(c.error)throw new Error('That authenticator code was not accepted. Nothing was changed.');
    await supabase.auth.refreshSession();await onSubmit({})}
   else await onSubmit({password:v});
   onClose()}catch(x:any){setE(x.message||'That did not work.')}
  setB(false)};
 return <Modal><form onSubmit={go} style={{maxWidth:440}}><h3>Confirm it is you</h3><p style={{fontSize:14}}>{what}</p>
  <label htmlFor="stepup-proof">{mode==='totp'?'6-digit code from your authenticator app':'Your password'}</label>
  {mode==='totp'?<input id="stepup-proof" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={v} onChange={x=>setV(x.target.value)} autoFocus required/>:<input id="stepup-proof" type="password" autoComplete="current-password" value={v} onChange={x=>setV(x.target.value)} autoFocus required/>}
  {e&&<div className="err" role="alert">{e}</div>}<br/><div className="row"><button className="btn" disabled={b}>{b?'Checking…':'Confirm'}</button><button type="button" className="btn alt" onClick={onClose}>Cancel</button></div></form></Modal>}

type Scope={kind:'self'}|{kind:'all'}|{kind:'account';id:string};
export function SessionList({scope,u}:{scope:Scope;u?:User}){
 const self=scope.kind==='self';
 const api=useCallback((action:string,extra:Record<string,any>={})=>self?fn('auth-session',{action,...extra}):Auth.accountsApi(action,{...(scope.kind==='account'?{profileId:scope.id}:{}),...extra}),[self,scope.kind==='account'?(scope as any).id:'']);
 const [tab,setTab]=useState<'active'|'history'|'alerts'>('active'),[data,setData]=useState<any>(null),[e,setE]=useState(''),[ok,setOk]=useState(''),[busy,setBusy]=useState(false),[step,setStep]=useState<any>(null),[f,setF]=useState('');
 const load=useCallback(async()=>{setBusy(true);setE('');try{const a=tab==='active'?'list-sessions':tab==='history'?'session-history':'session-alerts';const r=await api(a);setData({tab,r})}catch(x:any){setE(x.message);setData(null)}setBusy(false)},[api,tab]);
 useEffect(()=>{load()},[load]);
 // run an ending action; if the server asks for proof, show the dialog and retry with it
 const run=(label:string,action:string,extra:Record<string,any>,what:string)=>{
  const exec=async(proof:Record<string,any>={})=>{const r=await api(action,{...extra,...proof});
   if(r.current){await Auth.logout();location.reload();return}
   setOk(label+(typeof r.revoked==='number'?' ('+r.revoked+' ended).':'.'));await load()};
  (async()=>{setE('');setOk('');try{await exec()}catch(x:any){
    if(x.code==='MFA_STALE')setStep({mode:'totp',what,exec});else if(x.code==='PASSWORD_REQUIRED')setStep({mode:'password',what,exec});else setE(x.message)}})()};
 const sessions:any[]=data?.tab==='active'?data.r.sessions:[],hist:any[]=data?.tab==='history'?data.r.history:[],al=data?.tab==='alerts'?data.r:null;
 const match=(x:any)=>!f.trim()||JSON.stringify(x).toLowerCase().includes(f.trim().toLowerCase());
 const T=(k:any,l:string)=><button className={'btn '+(tab===k?'':'alt')} onClick={()=>setTab(k)}>{l}</button>;
 const Dev=({d,cur}:{d:any;cur?:boolean})=>{const I=ICON[d?.type]||HelpCircle;return <span style={{display:'inline-flex',gap:6,alignItems:'center'}}><I size={18} aria-hidden/><b>{d?.label||'Unknown device'}</b>{cur&&<span className="pill g">This device</span>}</span>};
 const Flags=({fi}:{fi:any[]})=><>{(fi||[]).map(x=><span key={x.code} className={'pill '+lvl(x.level)} title={x.text} style={{marginRight:4}}>{x.label}</span>)}</>;
 const who=!self&&scope.kind==='all';
 return <>
  <div className="card row" style={{flexWrap:'wrap'}}>{T('active','Active sessions')}{T('history','Session history')}{T('alerts','Suspicious activity')}<span style={{flex:1}}/><input placeholder="Filter" aria-label="Filter sessions" value={f} onChange={x=>setF(x.target.value)} style={{maxWidth:180}}/><button className="btn alt" onClick={load} disabled={busy}>Refresh</button></div>
  {e&&<div className="err" role="alert">{e}</div>}{ok&&<div className="ok" role="status">{ok}</div>}
  {busy&&!data&&<p>Loading…</p>}
  {tab==='active'&&data?.tab==='active'&&<div className="card scroll">
   <div className="row" style={{flexWrap:'wrap'}}><small style={{color:'var(--mut)',flex:1}}>{data.r.summary.active} active session(s){data.r.summary.flagged?' · '+data.r.summary.flagged+' flagged':''}. {self?'Sessions end on the server at once: a signed-out device cannot reach your data again without signing in.':''}</small>
    {self&&sessions.length>1&&<button className="btn red" onClick={()=>run('Other sessions signed out','revoke-other-sessions',{},'This signs out every other device. This device stays signed in.')}>Sign out all other sessions</button>}</div>
   {data.r.summary.manySessions&&<div className="err" role="alert">This account has more than 5 open sessions. If you do not recognise them, sign out the others and change your password.</div>}
   <table><thead><tr>{who&&<th>Account</th>}<th>Device</th><th>Network</th><th>Signed in</th><th>Last active</th><th>Expires</th><th>Security</th><th></th></tr></thead><tbody>
   {sessions.filter(match).map(s=><tr key={s.id} style={s.current?{background:'var(--bp-blue-l)'}:undefined}>
    {who&&<td><b>{s.userCode}</b><br/><small>{s.role}</small></td>}
    <td style={{whiteSpace:'normal'}}><Dev d={s.device} cur={s.current}/><br/><small style={{color:'var(--mut)'}}>{s.tracked?'':'Older session: limited details'}</small></td>
    <td>{s.network}</td><td>{when(s.startedAt)}</td><td title={when(s.lastActiveAt)}>{ago(s.lastActiveAt)}</td><td>{s.expiresAt?when(s.expiresAt):'-'}</td>
    <td style={{whiteSpace:'normal'}}>{s.aal==='aal2'?<span className="pill g"><ShieldCheck size={12} aria-hidden/> Two-step verified</span>:null} <Flags fi={s.flagInfo}/></td>
    <td><div className="row">{!s.current&&<button className="btn alt" onClick={()=>run('Session ended','revoke-session',scope.kind==='all'||(!self)?{profileId:s.userId,sessionId:s.id}:{sessionId:s.id},'This signs that device out immediately.')}>{self&&s.flagInfo?.length?'Not me: sign out':'Sign out'}</button>}
     {who&&<button className="btn red" onClick={()=>run('Account signed out everywhere','revoke-sessions',{profileId:s.userId},'This signs the account out on every device.')}>Everywhere</button>}</div></td></tr>)}</tbody></table>
   {!sessions.length&&<p style={{color:'var(--mut)'}}>No active sessions.</p>}</div>}
  {tab==='history'&&data?.tab==='history'&&<div className="card scroll"><small style={{color:'var(--mut)'}}>Newest first. History is kept for 180 days.</small>
   <table><thead><tr>{who&&<th>Account</th>}<th>Device</th><th>Network</th><th>Started</th><th>Last active</th><th>Status</th><th>Security</th></tr></thead><tbody>
   {hist.filter(match).map(h=><tr key={h.id}>{who&&<td><b>{h.userCode}</b><br/><small>{h.role}</small></td>}<td style={{whiteSpace:'normal'}}><Dev d={h.device}/></td><td>{h.network||'-'}</td><td>{when(h.startedAt)}</td><td>{when(h.lastActiveAt)}</td>
    <td style={{whiteSpace:'normal'}}>{h.status==='active'?<span className="pill g">Active</span>:<><span className="pill">Ended</span> {when(h.endedAt)}<br/><small>{REASON[h.endedReason]||h.endedReason}{h.endedBy&&h.endedReason?.includes('admin')?' ('+h.endedBy+')':''}</small></>}</td><td style={{whiteSpace:'normal'}}><Flags fi={h.flagInfo}/></td></tr>)}</tbody></table>
   {!hist.length&&<p style={{color:'var(--mut)'}}>No session history yet.</p>}</div>}
  {tab==='alerts'&&al&&<><div className="card row" style={{flexWrap:'wrap'}}><div><small style={{color:'var(--mut)'}}>Failed sign-ins (24 h)</small><h2 style={{margin:'4px 0',color:al.failedLogins24h>0?'var(--warn)':undefined}}>{al.failedLogins24h}</h2></div><div><small style={{color:'var(--mut)'}}>Flagged sessions ({al.days} days)</small><h2 style={{margin:'4px 0'}}>{al.flagged.length}</h2></div></div>
   <div className="card scroll"><h3><ShieldAlert size={16} aria-hidden/> Flagged sessions</h3><table><thead><tr>{who&&<th>Account</th>}<th>Started</th><th>Device</th><th>Network</th><th>Why it was flagged</th><th>Status</th></tr></thead><tbody>
    {al.flagged.filter(match).map((x:any)=><tr key={x.id}>{who&&<td><b>{x.userCode}</b></td>}<td>{when(x.startedAt)}</td><td style={{whiteSpace:'normal'}}><Dev d={x.device}/></td><td>{x.network||'-'}</td><td style={{whiteSpace:'normal'}}><Flags fi={x.flagInfo}/></td><td><span className={'pill '+(x.status==='active'?'g':'')}>{x.status==='active'?'Still active':'Ended'}</span></td></tr>)}</tbody></table>
    {!al.flagged.length&&<p style={{color:'var(--mut)'}}>Nothing suspicious in the last {al.days} days.</p>}</div>
   <div className="card scroll"><h3>Recent security events</h3><table><thead><tr><th>Time</th>{who&&<th>Account</th>}<th>Event</th><th>Severity</th><th>Detail</th></tr></thead><tbody>
    {al.events.filter(match).map((x:any)=><tr key={x.id}><td>{when(x.at)}</td>{who&&<td>{x.userCode||'-'}</td>}<td>{EVENT[x.event]||x.event}</td><td><span className={'pill '+(x.severity==='info'?'g':'r')}>{x.severity}</span></td><td style={{whiteSpace:'normal',fontSize:12}}>{x.flagInfo?x.flagInfo.map((z:any)=>z.label).join(', '):x.detail?.device||''}</td></tr>)}</tbody></table>
    {!al.events.length&&<p style={{color:'var(--mut)'}}>No events.</p>}</div></>}
  {step&&<StepUp mode={step.mode} what={step.what} onSubmit={step.exec} onClose={()=>setStep(null)}/>}</>}

export function MySessions({u}:{u:User}){return <><h1>My Sessions</h1><p style={{color:'var(--mut)'}}>Every device and browser signed in as {u.name}. If you see one you do not recognise, sign it out and change your password. Ending a session needs {u.mfaRequired?'a fresh code from your authenticator app':'your password'}.</p><SessionList scope={{kind:'self'}} u={u}/></>}
export const AdminSessions=()=><SessionList scope={{kind:'all'}}/>;
export function SessionsFor({id,name,onClose}:{id:string;name:string;onClose:()=>void}){return <Modal><h3>Sessions of {name}</h3><SessionList scope={{kind:'account',id}}/><br/><button className="btn" onClick={onClose}>Close</button></Modal>}
