import {Fragment,useState,useEffect,useRef,useCallback,lazy,Suspense} from 'react';import {Routes,Route,Navigate,NavLink,useLocation,useNavigate} from 'react-router-dom';
import {LayoutDashboard,Fuel,List,IndianRupee,Clock,Boxes,Users,LogOut,Car,Gauge,Scale,Receipt,FilePen,FileText,BarChart3,Bell,Settings as Cog,KeyRound,MonitorSmartphone,Trash2,ShieldCheck,Shield,RefreshCw,CalendarDays} from 'lucide-react';
import Intro from './Intro';import {content} from './content';import {applyNav} from './content/runtime';import * as D from './db';import {User,Toast,session,logout,canAny,settings} from './db';import {configured,whenExpired,supabase,fn} from './api';import * as Auth from './auth.js';
// Route code is loaded on demand (reports, accounts, admin, migration, ...), so a phone downloads only the screens it opens.
const lz=(f:()=>Promise<any>,n:string)=>lazy(()=>f().then(m=>({default:m[n]})));
const P2=()=>import('./pages2'),P3=()=>import('./pages3'),P4=()=>import('./pages4'),PM=()=>import('./migrate'),PA=()=>import('./admin');
const Vehicles=lz(P2,'Vehicles'),Nozzles=lz(P2,'Nozzles'),Recon=lz(P2,'Recon'),Expenses=lz(P2,'Expenses'),Corrections=lz(P2,'Corrections'),Reports=lz(P2,'Reports'),Notifications=lz(P2,'Notifications'),SettingsPage=lz(P2,'SettingsPage');
const SM=()=>import('./summary'),DailySummary=lz(SM,'DailySummary'),DaySummaryDialog=lz(SM,'DaySummaryDialog');
const Attendance=lz(P3,'Attendance'),Profile=lz(P3,'Profile'),ChangePassword=lz(P3,'ChangePassword'),AccountManagement=lz(P4,'AccountManagement'),MigrationPage=lz(PM,'MigrationPage'),AdminDashboard=lz(PA,'AdminDashboard'),MfaGate=lz(PA,'MfaGate');
const Analytics=lz(()=>import('./AnalyticsPage'),'Analytics');
const DataErase=lz(()=>import('./DataErase'),'DataErase');
const LoginRequests=lz(()=>import('./LoginRequests'),'LoginRequests');
const MySessions:any=lz(()=>import('./Sessions'),'MySessions');
const Wait=()=><div className="card" style={{textAlign:'center',color:'var(--mut)'}}>Loading…</div>;
import {Login,Dashboard,NewTx,Txs,Rates,Stock,Employees} from './pages';
export const Logo=()=><svg width="34" height="34" viewBox="0 0 40 40"><rect x="1" y="1" width="38" height="38" rx="10" fill="#003B70" stroke="#fff" strokeWidth="2"/><path d="M20 7c6 8 9 12 9 17a9 9 0 0 1-18 0c0-5 3-9 9-17z" fill="#E31E24"/><path d="M15 25h10" stroke="#fff" strokeWidth="3" strokeLinecap="round"/></svg>;
// route -> permission(s) that unlock it (any-of). Permissions come from the server; the server re-checks every action regardless of what is shown here.
export const NAV:[string,string,any,string[]|null][]=[
['/','Dashboard',LayoutDashboard,null],
['/analytics','Analytics',BarChart3,['tx.read_all','tx.read_own']],
['/new','New Transaction',Fuel,['tx.create']],
['/txs','Transactions',List,['tx.read_all','tx.read_own']],
['/rates','Fuel Rates',IndianRupee,['rate.change','tx.read_all']],
['/attendance','Attendance',Clock,['attendance.read_all','attendance.clock','attendance.read_own']],
['/stock','Fuel Stock',Boxes,['stock.read']],
['/employees','Employees',Users,['staff.read']],
['/vehicles','Vehicle Analytics',Car,['tx.read_all']],
['/nozzles','Dispensers & Nozzles',Gauge,['nozzle.reading']],
['/recon','Shift & Reconciliation',Scale,['recon.read_all','shift.close']],
['/expenses','Expenses',Receipt,['expense.read']],
['/corrections','Corrections',FilePen,['correction.review','correction.request']],
['/reports','Reports',FileText,['tx.read_all']],
['/daily','Daily Summary',CalendarDays,['tx.read_all']],
['/notifications','Notifications & Audit',Bell,null],
['/accounts','Account Management',ShieldCheck,['accounts.manage_staff']],
['/settings','Settings',Cog,['settings.manage']],
['/login-requests','Login Requests',KeyRound,['accounts.manage_staff']],
['/data-erase','Export & Erase',Trash2,['settings.manage']],
['/migration','Legacy Data Migration',FileText,['data.import']],
['/sessions','My Sessions',MonitorSmartphone,null],
['/password','Change Password',KeyRound,null]];
const ADMIN_NAV:[string,string,any,string[]|null][]=[['/admin','Admin Dashboard',Shield,null],['/data-erase','Export & Erase',Trash2,null],['/sessions','My Sessions',MonitorSmartphone,null],['/password','Change Password',KeyRound,null]];
const G=({p,children}:{p:string[];children:any})=>canAny(session(),p)?children:<Navigate to="/" replace/>;   // module-level: stable identity, so pages are not remounted on every data sync
type Phase='boot'|'login'|'mfa'|'loading'|'error'|'ready';
export default function App(){
 const [introDone,setIntroDone]=useState(false);
 const [phase,setPhase]=useState<Phase>('boot'),[err,setErr]=useState(''),[,bump]=useState(0),[toast,setToast]=useState<Toast|null>(null),[u,setU]=useState<User|null>(null),[sum,setSum]=useState<any>(null);
 const loc=useLocation(),nav=useNavigate(),restored=useRef(false);
 const [adminErase,setAdminErase]=useState(false);   // menu only; the server decides
 useEffect(()=>{setAdminErase(false);if(phase==='ready'&&u?.role==='ADMIN')fn('data-erase',{action:'status'}).then(r=>setAdminErase(!!r.allowed)).catch(()=>{})},[phase,u?.id,u?.role]);
 useEffect(()=>D.subscribe(()=>bump(x=>x+1)),[]);
 // phone nav is a horizontal strip: keep the current page's icon in view
 useEffect(()=>{if(phase==='ready')document.querySelector('.side a.active')?.scrollIntoView?.({inline:'center',block:'nearest'})},[loc.pathname,phase]);

 useEffect(()=>D.onSummary(setSum),[]);   // after a successful clock-out the employee's own daily summary is pushed here
 useEffect(()=>D.onToast(t=>{setToast(t);setTimeout(()=>setToast(c=>c===t?null:c),t.type==='ok'?2500:6000)}),[]);
 const finish=useCallback(async()=>{const c=session();setU(c?{...c}:null);if(!c){setPhase('login');return}
  if(c.mfaRequired&&c.aal!=='aal2'){setPhase('mfa');return}
  if(c.role==='ADMIN'){setPhase('ready');return}            // platform administrators have no business-data access; nothing to load
  setPhase('loading');try{await D.hydrate();setU({...session()!});setPhase('ready')}catch(e:any){setErr(e.message||'Could not load your data.');setPhase('error')}},[]);
 const start=useCallback(async()=>{setErr('');setPhase('boot');try{await D.bootstrapSession();await finish()}catch(e:any){setErr(e.message||'Cannot reach the server.');setPhase('error')}},[finish]);
 useEffect(()=>{if(!configured){setPhase('error');setErr('The app is not connected to Supabase yet. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (see README).');return}start()},[start]);
 const out=useCallback(async()=>{await logout();setSum(null);setU(null);setPhase('login');nav('/',{replace:true})},[nav]);
 useEffect(()=>whenExpired(()=>{out()}),[out]);
 // Session restoration: also react to the Auth SDK signing us out (token revoked elsewhere)
 useEffect(()=>{const {data}=supabase.auth.onAuthStateChange(ev=>{if(ev==='SIGNED_OUT'&&session()){D.logout().then(()=>{setU(null);setPhase('login')})}});return()=>data.subscription.unsubscribe()},[]);
 // Administrators are signed out after 15 idle minutes
 useEffect(()=>{if(!u||u.role!=='ADMIN'||phase!=='ready')return;let t:any;const reset=()=>{clearTimeout(t);t=setTimeout(()=>{Auth.clientEvent('idle_logout');out()},15*60000)};
  const ev=['click','keydown','mousemove','touchstart'];ev.forEach(e=>window.addEventListener(e,reset));reset();return()=>{clearTimeout(t);ev.forEach(e=>window.removeEventListener(e,reset))}},[u,phase,out]);
 // remember only the last route (non-sensitive UI preference)
 useEffect(()=>{if(phase!=='ready'||!u)return;
  if(!restored.current){restored.current=true;try{const s=JSON.parse(localStorage.getItem('bp_last_route')||'null');
   if(s&&s.id===u.id&&loc.pathname==='/'&&typeof s.path==='string'&&s.path.startsWith('/')&&s.path!=='/'){nav(s.path,{replace:true});return}}catch{}}
  try{localStorage.setItem('bp_last_route',JSON.stringify({id:u.id,path:loc.pathname+loc.search}))}catch{}},[u,phase,loc.pathname,loc.search,nav]);
 if(phase==='boot'||phase==='loading')return <div className="login"><div className="card" style={{textAlign:'center'}}><Logo/><h3>{phase==='boot'?'Starting…':'Loading your data…'}</h3><p style={{color:'var(--mut)',fontSize:13}}>Connecting to the central database.</p></div></div>;
 if(phase==='error')return <div className="login"><div className="card"><h3>Could not load</h3><div className="err">{err}</div><br/>{configured&&<button className="btn" style={{width:'100%'}} onClick={()=>session()?finish():start()}>Retry</button>}{session()&&<p style={{textAlign:'center',fontSize:13}}><a href="#" onClick={e=>{e.preventDefault();out()}}>Sign out</a></p>}</div></div>;
 if((phase==='login'||!u)&&!introDone&&content('intro.enabled')!=='off')return <Intro onStart={()=>setIntroDone(true)}/>;
 if(phase==='login'||!u)return <Routes><Route path="*" element={<Login onLogin={async()=>{await D.bootstrapSession();await finish()}}/>}/></Routes>;
 if(phase==='mfa')return <Suspense fallback={<Wait/>}><MfaGate u={u} onDone={async()=>{await supabase.auth.refreshSession();await D.bootstrapSession();await finish()}} onLogout={out}/></Suspense>;
 const isAdmin=u.role==='ADMIN',items=isAdmin?ADMIN_NAV.filter(n=>n[0]!=='/data-erase'||adminErase):NAV.filter(n=>(!n[3]||canAny(u,n[3]))&&!(n[0]==='/new'&&D.shiftEnded(u)));
 const live=D.sync.live;
 return <div className="app"><nav className="side">
  <div className="brand"><Logo/><div>{settings().name}<small>{isAdmin?'Platform administration':'Owner: '+settings().owner}</small></div></div>
  {applyNav(items,u.role).map(([to,l,I]:any,x,a)=><Fragment key={to}>{a[x].group&&a[x].group!==a[x-1]?.group&&<small className="navgroup">{a[x].group}</small>}<NavLink key={to} to={to} end={to==='/'} title={l} aria-label={l} className={({isActive})=>isActive?'active':''}><I size={18}/><span>{l}</span></NavLink></Fragment>)}
  <div className="side-foot">{!isAdmin&&<div className="meta" style={{marginBottom:6,color:'#10212b'}} title={D.sync.lastSync?'Last sync '+new Date(D.sync.lastSync).toLocaleTimeString():''}>{live?'● Live':'○ Reconnecting…'} <a href="#" style={{display:'inline',padding:0,background:'none'}} onClick={e=>{e.preventDefault();D.refresh().catch(()=>{})}} title="Refresh now"><RefreshCw size={12}/></a></div>}
  <div className="meta"><div className="who">{u.name}</div><div>{u.id} · {u.role}</div></div>
  <a href="#" onClick={e=>{e.preventDefault();out()}} title="Logout"><LogOut size={16}/><span>Logout</span></a></div></nav>
 <main className="main">{D.sync.error&&!isAdmin&&<div className="err">Could not refresh: {D.sync.error} <a href="#" onClick={e=>{e.preventDefault();D.refresh().catch(()=>{})}}>Retry</a></div>}
 {toast&&<div className={(toast.type==='ok'?'ok':'err')+' toast'}>{toast.msg}</div>}
 {sum&&<Suspense fallback={null}><DaySummaryDialog data={sum} onClose={()=>setSum(null)}/></Suspense>}
 <Suspense fallback={<Wait/>}><Routes>
  {isAdmin?<><Route path="/admin" element={<AdminDashboard u={u}/>}/><Route path="/data-erase" element={<DataErase u={u}/>}/><Route path="/sessions" element={<MySessions u={u}/>}/><Route path="/password" element={<ChangePassword u={u}/>}/><Route path="*" element={<Navigate to="/admin" replace/>}/></>:<>
  <Route path="/" element={<>{u.role==='OWNER'&&<LoginRequests compact/>}<Dashboard u={u}/></>}/>
  <Route path="/login-requests" element={<G p={['accounts.manage_staff']}><LoginRequests/></G>}/>
  <Route path="/analytics" element={<G p={['tx.read_all','tx.read_own']}><Analytics u={u}/></G>}/>
  <Route path="/new" element={<G p={['tx.create']}><NewTx u={u}/></G>}/>
  <Route path="/txs" element={<G p={['tx.read_all','tx.read_own']}><Txs u={u}/></G>}/>
  <Route path="/rates" element={<G p={['rate.change','tx.read_all']}><Rates u={u}/></G>}/>
  <Route path="/attendance" element={<G p={['attendance.read_all','attendance.clock','attendance.read_own']}><Attendance u={u}/></G>}/>
  <Route path="/stock" element={<G p={['stock.read']}><Stock u={u}/></G>}/>
  <Route path="/employees" element={<G p={['staff.read']}><Employees u={u}/></G>}/>
  <Route path="/employee/:id" element={<G p={['staff.read']}><Profile u={u}/></G>}/>
  <Route path="/vehicles" element={<G p={['tx.read_all']}><Vehicles u={u}/></G>}/>
  <Route path="/nozzles" element={<G p={['nozzle.reading']}><Nozzles u={u}/></G>}/>
  <Route path="/recon" element={<G p={['recon.read_all','shift.close']}><Recon u={u}/></G>}/>
  <Route path="/expenses" element={<G p={['expense.read']}><Expenses u={u}/></G>}/>
  <Route path="/corrections" element={<G p={['correction.review','correction.request']}><Corrections u={u}/></G>}/>
  <Route path="/reports" element={<G p={['tx.read_all']}><Reports u={u}/></G>}/>
  <Route path="/daily" element={<G p={['tx.read_all']}><DailySummary u={u}/></G>}/>
  <Route path="/notifications" element={<Notifications u={u}/>}/>
  <Route path="/sessions" element={<MySessions u={u}/>}/><Route path="/password" element={<ChangePassword u={u}/>}/>
  <Route path="/accounts" element={<G p={['accounts.manage_staff']}><AccountManagement u={u}/></G>}/>
  <Route path="/data-erase" element={<G p={['settings.manage']}><DataErase u={u}/></G>}/>
  <Route path="/migration" element={<G p={['data.import']}><MigrationPage u={u}/></G>}/>
  <Route path="/settings" element={<G p={['settings.manage']}><SettingsPage u={u}/></G>}/>
  <Route path="*" element={<Navigate to="/" replace/>}/></>}</Routes></Suspense></main></div>}
