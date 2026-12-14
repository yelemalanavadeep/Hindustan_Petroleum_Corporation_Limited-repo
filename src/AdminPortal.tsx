// Separate Administrator Console (open /admin.html). Signs in with the Supabase account's EMAIL + password.
// Same secure backend: the profile must be ADMIN + ACTIVE, and two-step verification (MFA) is still enforced.
import ControlCenter from './ControlCenter';
import {useState,useEffect,useCallback} from 'react';
import {ShieldCheck,Mail,Lock,Eye,EyeOff,LogOut} from 'lucide-react';
import {supabase,configured,fn} from './api';import * as Auth from './auth.js';import * as D from './db';import {User} from './db';
import {AdminDashboard,MfaGate} from './admin';
type Phase='boot'|'login'|'mfa'|'ready';
const CSS=`
.ap-wrap{min-height:100vh;display:grid;grid-template-columns:1.1fr 1fr;font-family:system-ui,Segoe UI,sans-serif}
.ap-hero{background:radial-gradient(circle at 20% 20%,#0A5596,#003B70 60%);color:#fff;padding:56px;display:flex;flex-direction:column;justify-content:center}
.ap-hero h1{font-size:38px;margin:18px 0 10px}.ap-hero p{color:#fff;max-width:420px;line-height:1.6}
.ap-badge{width:64px;height:64px;border-radius:18px;background:#E31E24;display:grid;place-items:center;box-shadow:0 10px 30px #10212b33}
.ap-side{display:grid;place-items:center;background:#F5F8FC;padding:24px}
.ap-form{width:min(400px,100%);background:#fff;border-radius:16px;padding:32px;box-shadow:0 20px 50px #003B7033}
.ap-form h2{margin:0 0 4px;color:#10212B}.ap-form small{color:#41586A}
.ap-f{position:relative;margin-top:16px}.ap-f label{display:block;font-size:13px;color:#41586A;margin-bottom:6px}
.ap-f input{width:100%;box-sizing:border-box;padding:12px 40px;border:1px solid #A9C0D8;border-radius:10px;font-size:15px;outline:none}
.ap-f input:focus{border-color:#003B70;box-shadow:0 0 0 3px #003B7040}
.ap-f .ic{position:absolute;left:12px;bottom:13px;color:#003B70;pointer-events:none}.ap-f .eye{position:absolute;right:4px;bottom:4px;width:36px;height:36px;display:grid;place-items:center;padding:0;background:none;border:0;border-radius:8px;color:#41586A;cursor:pointer}.ap-f .eye:hover{background:#E8F0F8;color:#10212B}
.ap-btn{width:100%;margin-top:22px;padding:13px;border:0;border-radius:10px;background:#E31E24;color:#fff;font-weight:700;font-size:15px;cursor:pointer}.ap-btn:disabled{opacity:.6}
.ap-top{border-bottom:3px solid #E31E24;background:linear-gradient(90deg,#004A8C,#003B70);color:#fff;padding:12px 24px;display:flex;align-items:center;gap:12px}
.ap-top b{font-size:17px}.ap-top .sp{flex:1}.ap-top button{background:#ffffff26;color:#fff;border:0;border-radius:8px;padding:8px 14px;cursor:pointer;display:flex;gap:6px;align-items:center}
.ap-main{max-width:1200px;margin:0 auto;padding:24px}.ap-top{flex-wrap:wrap}.ap-f input{min-height:44px}
@media(max-width:800px){.ap-wrap{grid-template-columns:1fr}.ap-hero{padding:28px}.ap-hero h1{font-size:28px}.ap-main{padding:14px}.ap-top{padding:10px 14px}}`;
export default function AdminPortal(){
 const [cc,setCc]=useState(true);
 const [phase,setPhase]=useState<Phase>('boot'),[u,setU]=useState<User|null>(null),[err,setErr]=useState(''),[email,setEmail]=useState(''),[pw,setPw]=useState(''),[show,setShow]=useState(false),[busy,setBusy]=useState(false),[mode,setMode]=useState<'login'|'setup'>('login'),[sc,setSc]=useState({code:'',pw:'',pw2:''}),[info,setInfo]=useState('');
 const finish=useCallback(async()=>{
  const {data:ss}=await supabase.auth.getSession();if(!ss.session){setPhase('login');return}
  try{await fn('auth-session',{action:'me'})}catch(x:any){await supabase.auth.signOut({scope:'local'});setErr('Server said: '+(x.message||'unknown error')+(x.code?' ['+x.code+']':'')+(x.status?' (HTTP '+x.status+')':''));setPhase('login');return}
  const c=await D.bootstrapSession();
  if(!c){await supabase.auth.signOut({scope:'local'});setErr('No administrator profile could be loaded for this account.');setPhase('login');return}
  if(c.role!=='ADMIN'){await D.logout();setErr('This console is for administrators only.');setPhase('login');return}
  setU({...c});setPhase(c.mfaRequired&&c.aal!=='aal2'?'mfa':'ready')},[]);
 useEffect(()=>{if(!configured){setErr('Not connected to Supabase. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in .env.local and restart.');setPhase('login');return}
  finish().catch(()=>setPhase('login'))},[finish]);
 const out=useCallback(async()=>{await D.logout();setU(null);setPw('');setPhase('login')},[]);
 useEffect(()=>{if(phase!=='ready')return;let t:any;const reset=()=>{clearTimeout(t);t=setTimeout(out,15*60000)};
  const ev=['click','keydown','mousemove','touchstart'];ev.forEach(e=>window.addEventListener(e,reset));reset();return()=>{clearTimeout(t);ev.forEach(e=>window.removeEventListener(e,reset))}},[phase,out]);
 const submit=async(e:any)=>{e.preventDefault();setErr('');setBusy(true);
  try{
   if(email.includes('@')){const {error}=await supabase.auth.signInWithPassword({email:email.trim(),password:pw});if(error)throw new Error('Incorrect email/User ID or password.')}
   else await Auth.login(email,pw);   // Administrators created in the dashboard sign in with their User ID (same server-side checks, throttling and audit as staff)
   await finish()}catch(x:any){setErr(x.message||'Sign-in failed.')}
  setBusy(false)};
 const setup=async(e:any)=>{e.preventDefault();setErr('');setInfo('');if(sc.pw!==sc.pw2){setErr('The two passwords do not match.');return}setBusy(true);
  try{await Auth.completeCredential(email,sc.code,sc.pw);setInfo('Password saved. Sign in with your User ID and the new password; you will then enrol two-step verification.');setMode('login');setPw('');setSc({code:'',pw:'',pw2:''})}catch(x:any){setErr(x.message||'That did not work.')}
  setBusy(false)};
 if(phase==='boot')return <div style={{minHeight:'100vh',display:'grid',placeItems:'center',background:'#003B70',color:'#fff'}}>Loading…</div>;
 if(phase==='mfa'&&u)return <div className="login"><style>{CSS}</style><MfaGate u={u} onDone={async()=>{await supabase.auth.refreshSession();await finish()}} onLogout={out}/></div>;
 if(phase==='ready'&&u)return <div style={{minHeight:'100vh',background:'#F5F8FC'}}><style>{CSS}</style>
  <div className="ap-top"><ShieldCheck size={22} style={{flex:"none"}}/><b>Administrator Console</b><span className="sp"/><span style={{fontSize:13,opacity:.85}}>{u.name} · {u.id}</span><button onClick={out}><LogOut size={15}/>Sign out</button></div>
  <div className="ap-main"><div className="row" style={{marginBottom:14}}><button className={'btn '+(cc?'':'alt')} onClick={()=>setCc(true)}>Website control center</button><button className={'btn '+(cc?'alt':'')} onClick={()=>setCc(false)}>Platform administration</button></div>{cc?<ControlCenter/>:<AdminDashboard u={u}/>}</div></div>;
 return <div className="ap-wrap"><style>{CSS}</style>
  <div className="ap-hero"><div className="ap-badge"><ShieldCheck size={34} color="#fff"/></div><h1>Administrator Console</h1><p>HINDUSTAN PETROLEUM CORPORATION LIMITED platform administration. Restricted access: every sign-in is verified, two-step protected and recorded in the audit log.</p></div>
  <div className="ap-side">{mode==='setup'?<form className="ap-form" onSubmit={setup}><h2>First-time setup</h2><small>Enter your User ID, the one-time code you were given and choose a password</small>
   <div className="ap-f"><label>User ID</label><Mail className="ic" size={18}/><input autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)}/></div>
   <div className="ap-f"><label>One-time code</label><Lock className="ic" size={18}/><input required value={sc.code} onChange={e=>setSc({...sc,code:e.target.value})} autoComplete="one-time-code"/></div>
   <div className="ap-f"><label>New password (10+ characters, letters and digits)</label><Lock className="ic" size={18}/><input type="password" autoComplete="new-password" required value={sc.pw} onChange={e=>setSc({...sc,pw:e.target.value})}/></div>
   <div className="ap-f"><label>Repeat password</label><Lock className="ic" size={18}/><input type="password" autoComplete="new-password" required value={sc.pw2} onChange={e=>setSc({...sc,pw2:e.target.value})}/></div>
   {err&&<div className="err">{err}</div>}<button className="ap-btn" disabled={busy}>{busy?'Saving…':'Save password'}</button><p style={{textAlign:'center',fontSize:13}}><a href="#" onClick={e=>{e.preventDefault();setErr('');setMode('login')}}>Back to sign in</a></p></form>
  :<form className="ap-form" onSubmit={submit}><h2>Admin sign in</h2><small>Use your administrator User ID (or email) and password</small>
   <div className="ap-f"><label>User ID or email</label><Mail className="ic" size={18}/><input type="text" autoComplete="username" autoCapitalize="none" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="ADMIN001 or admin@example.com"/></div>
   <div className="ap-f"><label>Password</label><Lock className="ic" size={18}/><input type={show?'text':'password'} autoComplete="current-password" required value={pw} onChange={e=>setPw(e.target.value)}/><button type="button" className="eye" onClick={()=>setShow(!show)}>{show?<EyeOff size={18}/>:<Eye size={18}/>}</button></div>
   {info&&<div className="ok">{info}</div>}{err&&<div className="err">{err}</div>}
   <button className="ap-btn" disabled={busy}>{busy?'Signing in…':'Sign in'}</button><p style={{textAlign:'center',fontSize:13}}><a href="#" onClick={e=>{e.preventDefault();setErr('');setInfo('');setMode('setup')}}>I have a setup code</a></p></form>}</div></div>}
