// Admin Dashboard (platform administration) + shared account-management panel. Reads use RLS (admin sessions need MFA/aal2); every change goes through Edge Functions.
import {useEffect,useState,useCallback} from 'react';
import {Lock} from 'lucide-react';import {supabase} from './api';import * as Auth from './auth.js';import * as D from './db';import {User} from './db';import {Logo} from './App';import {AccountImport} from './migrate';import AdminOverview from './AdminOverview';import ApprovalCenter from './ApprovalCenter';import BackupRecovery from './BackupRecovery';import SystemHealth from './SystemHealth';import {SessionList,AdminSessions,MySessions,SessionsFor,StepUp} from './Sessions';
const when=(s?:string|number|null)=>s?new Date(s).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}):'-';
const ROLES=['OWNER','MANAGER','ACCOUNTANT','EMPLOYEE','ADMIN'],BIZ=['OWNER','MANAGER','ACCOUNTANT','EMPLOYEE'];
const STATUS:Record<string,[string,string]>={ACTIVE:['Active','g'],DISABLED:['Deactivated','r'],PENDING_SETUP:['Setup pending',''],LOGIN_DELETED:['Login deleted','r'],REMOVED:['Removed','r']};
const Msg=({e,m}:{e?:string;m?:string})=><>{e&&<div className="err">{e}</div>}{m&&<div className="ok">{m}</div>}</>;
const Empty=()=><p style={{color:'var(--mut)'}}>No records available.</p>;
// One-time code shown once, never stored in the browser beyond this component's state
export function CodeCard({c,onHide}:{c:{id:string;code:string;why:string;exp?:string};onHide:()=>void}){
 return <div className="card"><h3>{c.why}: {c.id}</h3><p style={{fontSize:13}}>Give this one-time code to the person privately (in person or a secure channel, never a group chat). It is shown only now, stored only as a hash, works once{c.exp?' and expires '+when(c.exp):''}. They enter it on the sign-in page. It is not a password and cannot be used to read one.</p>
 <h2 style={{letterSpacing:2,userSelect:'all'}}><code>{c.code}</code></h2><div className="row"><button className="btn" onClick={()=>navigator.clipboard?.writeText(c.code)}>Copy</button><button className="btn alt" onClick={onHide}>Hide</button></div></div>}
export function Modal({children}:{children:any}){return <div role="dialog" aria-modal="true" style={{position:'fixed',inset:0,background:'#10212b8c',display:'grid',placeItems:'center',zIndex:50,overflow:'auto'}}><div className="card" style={{width:'min(560px,94vw)',marginBottom:0,maxHeight:'90vh',overflow:'auto'}}>{children}</div></div>}
type Acc={id:string;user_code:string;full_name:string;role:string;status:string;created_at:string;last_login_at:string|null;phone:string|null;employee_profiles?:any};
type Pending={kind:'status'|'setpw'|'setup'|'revoke'|'del1'|'del2'|'rename'|'edit'|'perms'|'history'|'details'|'restore';acc:Acc;to?:string};
const COPY:Record<string,[string,string]>={
 setpw:['Set password','Type a new password for this person. It takes effect now, the account is activated if it was waiting for setup, and every device they were signed in on is signed out. Give them the password privately.'],
 setup:['Issue one-time setup code','A new single-use setup code is generated. The account is set to "setup pending" (the current password stops working and all sessions end) until the person creates a new password with the code.'],
 revoke:['Revoke sessions','Every device signed in as this account is signed out now. The password is not changed.'],
 del1:['Delete login','The login is removed and all sessions end. The profile, transactions, attendance and financial records are KEPT. The User ID stays reserved.'],
 restore:['Restore account','The account is brought back as "setup pending": the old password stays dead, access returns only after the person sets a NEW password with a one-time setup code (shown once, next). Past records, roster entry and User ID history are unchanged.'],
 del2:['Delete login and dashboard access','The login is removed, dashboard access is removed and the person leaves active listings. Financial records and audit history are KEPT. Cannot be undone from this screen.']};
/** staffOnly = the Owner's "Account Management" (employee/manager/accountant only). Otherwise the platform Admin view (all roles). */
export function UsersPanel({u,staffOnly}:{u:User;staffOnly:boolean}){
 const [rows,setRows]=useState<Acc[]>([]),[load,setLoad]=useState(true),[err,setErr]=useState(''),[ok,setOk]=useState(''),[busy,setBusy]=useState(false),[code,setCode]=useState<any>(null),[pend,setPend]=useState<Pending|null>(null),[sv,setSv]=useState<Acc|null>(null),[rvStep,setRvStep]=useState<Acc|null>(null);
 const [q,setQ]=useState(''),[fr,setFr]=useState(''),[fs,setFs]=useState(''),[showRemoved,setShowRemoved]=useState(false);
 const [f,setF]=useState({name:'',role:'EMPLOYEE',userId:'',phone:'',shift:'Morning',password:''}),[newPw,setNewPw]=useState(''),[showPw,setShowPw]=useState(false),[next,setNext]=useState('');
 const [ed,setEd]=useState({name:'',phone:'',shift:'Morning',role:''}),[newId,setNewId]=useState('');
 const roles=staffOnly?['EMPLOYEE','MANAGER','ACCOUNTANT']:ROLES;
 const reload=useCallback(async()=>{setErr('');try{
  const {data,error}=await supabase.from('profiles').select('id,user_code,full_name,role,status,created_at,last_login_at,phone,employee_profiles(shift,phone)').order('created_at',{ascending:false});if(error)throw error;
  setRows((data as any[]).filter(a=>!staffOnly||roles.includes(a.role)));
  }catch(x:any){setErr(x.message)}setLoad(false)},[staffOnly]);
 useEffect(()=>{reload()},[reload]);
 useEffect(()=>{Auth.accountsApi('next-id',{role:f.role}).then(r=>setNext(r.id)).catch(()=>{})},[f.role,rows.length]);
 const canAdm=D.can(u,'platform.admins');
 const run=async(fn:()=>Promise<void>)=>{setBusy(true);setErr('');setOk('');try{await fn();await reload()}catch(x:any){setErr(x.message)}setBusy(false)};
 const create=(withPw:boolean)=>run(async()=>{const r=await Auth.accountsApi('create',{name:f.name,role:f.role,userId:f.userId.trim()||undefined,phone:f.phone,shift:f.shift,password:withPw?f.password:undefined});
  if(r.setup){setCode({id:r.userId,code:r.setup.code,exp:r.setup.expiresAt,why:'Account created. Setup code'});setOk('Account '+r.userId+' created. '+(r.warning||'It becomes active after the person sets their password.'))}
  else setOk('Account '+r.userId+' created and active now. Sign in with User ID '+r.userId+' and the password you typed. Give it to the person privately.');
  setF({...f,name:'',userId:'',phone:'',password:''})});
 const confirm=()=>{const p=pend;if(!p)return;setPend(null);run(async()=>{const id=p.acc.id,n=p.acc.user_code;
  if(p.kind==='status'){await Auth.accountsApi('set-status',{profileId:id,status:p.to});setOk(n+(p.to==='ACTIVE'?' activated.':' deactivated and signed out.'))}
  else if(p.kind==='setpw'){await Auth.accountsApi('set-password',{profileId:id,password:newPw});setNewPw('');setOk('Password set for '+n+'. They can sign in now with the new password.')}
  else if(p.kind==='setup'){const r=await Auth.accountsApi('issue-setup',{profileId:id});setCode({id:n,code:r.setup.code,exp:r.setup.expiresAt,why:'Setup code'});setOk('Setup re-initiated for '+n+'.')}
  else if(p.kind==='revoke'){try{await Auth.accountsApi('revoke-sessions',{profileId:id});setOk('Sessions revoked for '+n+'.')}catch(x:any){if(x.code==='MFA_STALE')setRvStep(p.acc);else throw x}}
  else if(p.kind==='restore'){const r=await Auth.accountsApi('restore',{profileId:id});setCode({id:n,code:r.setup.code,exp:r.setup.expiresAt,why:'Account restored. Setup code'});setOk(n+' restored. It becomes active when the person sets a new password with the code.')}
  else if(p.kind==='del1'){await Auth.accountsApi('delete-login',{profileId:id});setOk('Login deleted for '+n+'. Records kept.')}
  else if(p.kind==='del2'){await Auth.accountsApi('remove-access',{profileId:id});setOk(n+' removed from active use. Records kept.')}
  else if(p.kind==='rename'){const r=await Auth.accountsApi('change-user-id',{profileId:id,newId:newId.trim()});setNewId('');setOk('User ID changed from '+r.oldId+' to '+r.newId+'.')}
  else if(p.kind==='edit'){await Auth.accountsApi('update',{profileId:id,name:ed.name,phone:ed.phone,shift:p.acc.role==='EMPLOYEE'?ed.shift:undefined,role:ed.role&&ed.role!==p.acc.role?ed.role:undefined});setOk('Account updated.')}})};
 const list=rows.filter(a=>(showRemoved||a.status!=='REMOVED')&&(!fr||a.role===fr)&&(!fs||a.status===fs)&&(!q||(a.user_code+' '+a.full_name+' '+(a.phone||'')).toLowerCase().includes(q.toLowerCase())));
 const P=(kind:Pending['kind'],acc:Acc,to?:string)=>{setNewId('');setNewPw('');setEd({name:acc.full_name,phone:acc.phone||'',shift:(Array.isArray(acc.employee_profiles)?acc.employee_profiles[0]:acc.employee_profiles)?.shift||'Morning',role:acc.role});setPend({kind,acc,to})};
 return <>{err&&<div className="err">{err} <a href="#" onClick={e=>{e.preventDefault();reload()}}>Retry</a></div>}{ok&&<div className="ok">{ok}</div>}
 {code&&<CodeCard c={code} onHide={()=>setCode(null)}/>}
 <div className="card"><h3>Create account</h3><div className="grid">
  <div><label>Full name</label><input value={f.name} onChange={e=>setF({...f,name:e.target.value})}/></div>
  <div><label>Role</label><select value={f.role} onChange={e=>setF({...f,role:e.target.value})}>{roles.map(r=><option key={r}>{r}</option>)}</select></div>
  <div><label>User ID (blank = generated: {next||'…'}) <a href="#" onClick={e=>{e.preventDefault();setF({...f,userId:next})}}>use it</a></label><input value={f.userId} onChange={e=>setF({...f,userId:e.target.value})} placeholder="4-20 letters, digits, - or _"/></div>
  <div><label>Phone</label><input value={f.phone} onChange={e=>setF({...f,phone:e.target.value})}/></div>
  <div><label>Password (optional, 10+ characters with letters and digits)</label><input type={showPw?'text':'password'} autoComplete="new-password" value={f.password} onChange={e=>setF({...f,password:e.target.value})} placeholder="leave blank to use a setup code"/><label style={{fontSize:12}}><input type="checkbox" style={{width:'auto'}} checked={showPw} onChange={e=>setShowPw(e.target.checked)}/> Show password</label></div>
  {f.role==='EMPLOYEE'&&<div><label>Shift</label><select value={f.shift} onChange={e=>setF({...f,shift:e.target.value})}><option>Morning</option><option>Afternoon</option><option>Night</option></select></div>}</div><br/>
  <button className="btn" disabled={busy||!f.name.trim()||(f.role==='ADMIN'&&!canAdm)} onClick={()=>create(false)}>Create and issue setup code</button> <button className="btn alt" disabled={busy||!f.name.trim()||f.password.length<10||(f.role==='ADMIN'&&!canAdm)} onClick={()=>create(true)}>Create with this User ID & password</button>
  <p style={{fontSize:12,color:'var(--mut)'}}>Setup code: the account stays inactive until the person creates their own password with the code. Password: the account is active immediately with the User ID and password you typed. Permissions can be adjusted afterwards (Roles & Permissions).{f.role==='ADMIN'&&' A new Admin gets a separate login, must enrol two-step verification, and can be limited individually with the Permissions button.'}</p></div>
 <div className="row" style={{flexWrap:'wrap',margin:'0 0 8px'}}>{Object.keys(STATUS).map(k=><span key={k} className={'pill '+STATUS[k][1]} style={{cursor:'pointer'}} onClick={()=>setFs(fs===k?'':k)}>{STATUS[k][0]}: {rows.filter(a=>a.status===k).length}</span>)}<span className="pill">Total: {rows.length}</span></div>
 <div className="card scroll"><div className="row"><input placeholder="Search User ID, name or phone" value={q} onChange={e=>setQ(e.target.value)}/><select value={fr} onChange={e=>setFr(e.target.value)}><option value="">All roles</option>{roles.map(r=><option key={r}>{r}</option>)}</select>
  <select value={fs} onChange={e=>setFs(e.target.value)}><option value="">All statuses</option>{Object.keys(STATUS).map(s=><option key={s} value={s}>{STATUS[s][0]}</option>)}</select>
  <label style={{flex:'none'}}><input type="checkbox" style={{width:'auto'}} checked={showRemoved} onChange={e=>setShowRemoved(e.target.checked)}/> Show removed</label></div>
  {load?<p>Loading…</p>:<table><thead><tr><th>User ID</th><th>Name</th><th>Role</th><th>Status</th><th>Created</th><th>Last login</th><th>Actions</th></tr></thead><tbody>{list.map(a=>{const [l,c]=STATUS[a.status]||[a.status,''],self=a.id===u.uid,noRights=a.role==='ADMIN'&&!canAdm,live=!['LOGIN_DELETED','REMOVED'].includes(a.status);
   return <tr key={a.id}><td><b>{a.user_code}</b></td><td>{a.full_name}</td><td>{a.role}</td><td><span className={'pill '+c}>{l}</span></td><td>{when(a.created_at)}</td><td>{when(a.last_login_at)}</td>
   <td>{self?<div className="row" style={{flexWrap:'wrap'}}><i style={{color:'var(--mut)'}}>This is you</i><button className="btn alt" onClick={()=>P('details',a)}>Details</button></div>:noRights?<i style={{color:'var(--mut)'}}>Only a platform administrator can manage Admin accounts</i>:<div className="row" style={{flexWrap:'wrap'}}><button className="btn alt" disabled={busy} onClick={()=>P('details',a)}>Details</button>
    {['LOGIN_DELETED','REMOVED'].includes(a.status)&&<button className="btn" disabled={busy} onClick={()=>P('restore',a)}>Restore</button>}
    {live&&<button className="btn alt" disabled={busy} onClick={()=>P('edit',a)}>Edit</button>}
    {live&&<button className="btn alt" disabled={busy} onClick={()=>P('setup',a)}>{a.status==='PENDING_SETUP'?'New setup code':'Reset / setup code'}</button>}
    {a.status==='ACTIVE'&&<button className="btn alt" disabled={busy} onClick={()=>P('status',a,'DISABLED')}>Deactivate</button>}
    {a.status==='DISABLED'&&<button className="btn alt" disabled={busy} onClick={()=>P('status',a,'ACTIVE')}>Activate</button>}
    {live&&<button className="btn alt" disabled={busy} onClick={()=>setSv(a)}>Sessions</button>}
    {live&&<button className="btn alt" disabled={busy} onClick={()=>P('revoke',a)}>Revoke sessions</button>}
    {['PENDING_SETUP','ACTIVE','DISABLED'].includes(a.status)&&<button className="btn alt" disabled={busy} onClick={()=>P('setpw',a)}>Set password</button>}
    {live&&<button className="btn alt" disabled={busy} onClick={()=>P('rename',a)}>Change ID</button>}
    {!staffOnly&&live&&D.can(u,'platform.permissions')&&<button className="btn alt" disabled={busy} onClick={()=>P('perms',a)}>Permissions</button>}
    <button className="btn alt" disabled={busy} onClick={()=>P('history',a)}>History</button>
    {live&&a.role!=='OWNER'&&a.role!=='ADMIN'&&<><button className="btn red" disabled={busy} onClick={()=>P('del1',a)}>Delete login</button><button className="btn red" disabled={busy} onClick={()=>P('del2',a)}>Delete login & access</button></>}</div>}</td></tr>})}</tbody></table>}
  {!load&&!list.length&&<Empty/>}</div>
 {sv&&<SessionsFor id={sv.id} name={sv.user_code} onClose={()=>setSv(null)}/>}
 {rvStep&&<StepUp mode="totp" what={'Signing '+rvStep.user_code+' out everywhere needs a fresh code from your authenticator app.'} onSubmit={async()=>{await Auth.accountsApi('revoke-sessions',{profileId:rvStep.id});setOk('Sessions revoked for '+rvStep.user_code+'.')}} onClose={()=>{setRvStep(null);reload()}}/>}
 {pend&&pend.kind==='perms'&&<PermsModal acc={pend.acc} onClose={()=>{setPend(null);reload()}}/>}
 {pend&&pend.kind==='history'&&<HistoryModal acc={pend.acc} onClose={()=>setPend(null)}/>}
 {pend&&pend.kind==='details'&&<DetailsModal acc={pend.acc} onClose={()=>setPend(null)}/>}
 {pend&&!['perms','history','details'].includes(pend.kind)&&<Modal><h3>{pend.kind==='status'?(pend.to==='ACTIVE'?'Activate account':'Deactivate account'):pend.kind==='rename'?'Change User ID':pend.kind==='edit'?'Edit account':COPY[pend.kind][0]}: {pend.acc.user_code}</h3>
  {pend.kind==='edit'?<><label>Name</label><input value={ed.name} onChange={e=>setEd({...ed,name:e.target.value})}/><label>Phone</label><input value={ed.phone} onChange={e=>setEd({...ed,phone:e.target.value})}/>{pend.acc.role==='EMPLOYEE'&&<><label>Shift</label><select value={ed.shift} onChange={e=>setEd({...ed,shift:e.target.value})}><option>Morning</option><option>Afternoon</option><option>Night</option></select></>}
   <label>Role (changing it ends the person's sessions and clears individual permission overrides)</label><select value={ed.role} onChange={e=>setEd({...ed,role:e.target.value})}>{roles.map(r=><option key={r}>{r}</option>)}</select></>
  :pend.kind==='rename'?<><p style={{fontSize:13}}>The new User ID replaces the old one everywhere. Password, role and history stay. The person is signed out. The old ID can never be reused.</p><label>New User ID</label><input value={newId} onChange={e=>setNewId(e.target.value)} autoFocus/></>
  :pend.kind==='setpw'?<><p style={{fontSize:13}}>{COPY.setpw[1]}</p><label>New password (10+ characters, letters and digits, must not contain the User ID)</label><input type="text" autoComplete="off" value={newPw} onChange={e=>setNewPw(e.target.value)} autoFocus/></>
  :pend.kind==='status'?<p style={{fontSize:14}}>{pend.to==='ACTIVE'?'The account can sign in again with its existing password.':'The account is blocked immediately: sessions end, API access stops even for unexpired tokens, and nothing is deleted.'}</p>
  :<p style={{fontSize:14}}>{COPY[pend.kind][1]}</p>}
  <div className="row" style={{marginTop:12}}><button className="btn alt" onClick={()=>setPend(null)}>Cancel</button><button className={'btn'+(pend.kind==='del1'||pend.kind==='del2'?' red':'')} disabled={(pend.kind==='rename'&&!newId.trim())||(pend.kind==='setpw'&&newPw.length<10)} onClick={confirm}>Confirm</button></div></Modal>}</>}
function DetailsModal({acc,onClose}:{acc:Acc;onClose:()=>void}){
 const [d,setD]=useState<any>(null),[e,setE]=useState('');
 useEffect(()=>{Auth.accountsApi('details',{profileId:acc.id}).then(r=>setD(r.details)).catch(x=>setE(x.message))},[acc.id]);
 const R=(k:string,v:any)=><tr key={k}><td><b>{k}</b></td><td style={{whiteSpace:'normal'}}>{v??'-'}</td></tr>;
 return <Modal><h3>Account details: {acc.user_code}</h3>{e&&<div className="err">{e}</div>}{!d&&!e&&<p>Loading…</p>}
  {d&&<div className="scroll"><table><tbody>{R('Name',d.name)}{R('Role',d.role)}{R('Status',(STATUS[d.status]||[d.status])[0])}{R('Phone',d.phone)}{R('Created',when(d.createdAt))}{R('Created by',d.createdBy)}{R('Last sign-in',when(d.lastLoginAt))}{R('Last activity',when(d.lastActivityAt))}{R('Password set',when(d.passwordSetAt))}{R('Active sessions',d.activeSessions)}{R('Two-step verification',d.mfaRequired?(d.mfaEnrolled?'Enrolled':'Required, not enrolled yet'):'Not required')}{R('Failed sign-ins (24 h)',d.failedLogins24h)}{R('Open recovery requests',d.openRecoveryRequests)}{R('Unused setup code',d.pendingSetupCode?'Yes':'No')}
   {R('Previous User IDs',(d.idHistory||[]).map((h:any)=>h.old+' → '+h.new+' ('+when(h.at)+')').join('; ')||'None')}{R('Individual permission overrides',(d.overrides||[]).map((o:any)=>o.permission+(o.allow?' allowed':' denied')).join(', ')||'None')}</tbody></table></div>}
  <br/><button className="btn" onClick={onClose}>Close</button></Modal>}
function HistoryModal({acc,onClose}:{acc:Acc;onClose:()=>void}){
 const [rows,setRows]=useState<any[]>([]),[e,setE]=useState('');
 useEffect(()=>{supabase.from('account_audit').select('created_at,actor_code,action,detail').eq('target_profile',acc.id).order('id',{ascending:false}).limit(100).then(({data,error})=>{if(error)setE(error.message);else setRows(data||[])})},[acc.id]);
 return <Modal><h3>Account history: {acc.user_code}</h3>{e&&<div className="err">{e}</div>}<div className="scroll"><table><thead><tr><th>Time</th><th>By</th><th>Action</th></tr></thead><tbody>{rows.map((r,i)=><tr key={i}><td>{when(r.created_at)}</td><td>{r.actor_code||'system'}</td><td style={{whiteSpace:'normal'}}>{r.action}</td></tr>)}</tbody></table>{!rows.length&&<Empty/>}</div><br/><button className="btn" onClick={onClose}>Close</button></Modal>}
function PermsModal({acc,onClose}:{acc:Acc;onClose:()=>void}){
 const [perms,setPerms]=useState<any[]>([]),[roleP,setRoleP]=useState<Set<string>>(new Set()),[ov,setOv]=useState<Record<string,boolean>>({}),[ch,setCh]=useState<Record<string,boolean|null>>({}),[e,setE]=useState(''),[ok,setOk]=useState(''),[b,setB]=useState(false);
 useEffect(()=>{(async()=>{try{const [p,r,o]=await Promise.all([supabase.from('permissions').select('key,label,locked').order('key'),supabase.from('role_permissions').select('permission').eq('role',acc.role),supabase.from('user_permission_overrides').select('permission,allow').eq('profile_id',acc.id)]);
  if(p.error)throw p.error;setPerms((p.data||[]).filter((x:any)=>acc.role==='ADMIN'?x.key.startsWith('platform.'):!x.locked));setRoleP(new Set((r.data||[]).map((x:any)=>x.permission)));setOv(Object.fromEntries((o.data||[]).map((x:any)=>[x.permission,x.allow])))}catch(x:any){setE(x.message)}})()},[acc.id,acc.role]);
 const val=(k:string)=>k in ch?ch[k]:(k in ov?ov[k]:null);
 const save=async()=>{setB(true);setE('');try{await Auth.permsApi('set-overrides',{profileId:acc.id,changes:ch});setOk('Saved. Takes effect immediately; the person was signed out.');setCh({})}catch(x:any){setE(x.message)}setB(false)};
 return <Modal><h3>Individual permissions: {acc.user_code} ({acc.role})</h3><p style={{fontSize:13,color:'var(--mut)'}}>"Role default" follows the role. {acc.role==='ADMIN'?'This Administrator holds platform permissions only. Deny any of them to limit this Admin (for example, allow security monitoring but not account management). At least one Admin always keeps account, Admin and permission management.':'Owner-only and platform permissions are locked and cannot be granted individually.'}</p><Msg e={e} m={ok}/>
 <div className="scroll"><table><tbody>{perms.map(p=><tr key={p.key}><td style={{whiteSpace:'normal'}}>{p.label}<br/><small style={{color:'var(--mut)'}}>{p.key} · role default: {roleP.has(p.key)?'allowed':'denied'}</small></td>
  <td><small>{(val(p.key)===null?roleP.has(p.key):val(p.key))?'Effective: allowed':'Effective: denied'}</small><br/><select value={val(p.key)===null?'':String(val(p.key))} onChange={x=>setCh({...ch,[p.key]:x.target.value===''?null:x.target.value==='true'})}><option value="">Role default</option><option value="true">Allow</option><option value="false">Deny</option></select></td></tr>)}</tbody></table></div><br/>
 <div className="row"><button className="btn alt" onClick={onClose}>Close</button><button className="btn" disabled={b||!Object.keys(ch).length} onClick={save}>Save overrides</button></div></Modal>}
function Recovery(){
 const [rows,setRows]=useState<any[]>([]),[e,setE]=useState(''),[ok,setOk]=useState(''),[code,setCode]=useState<any>(null),[busy,setBusy]=useState(false),[note,setNote]=useState<Record<string,string>>({}),[fs,setFs]=useState(''),[q,setQ]=useState('');
 const load=useCallback(async()=>{try{setRows((await Auth.recoveryApi('list')).requests)}catch(x:any){setE(x.message)}},[]);useEffect(()=>{load();const t=setInterval(load,20000);return()=>clearInterval(t)},[load]);
 const act=async(a:string,id:string)=>{setBusy(true);setE('');setOk('');try{const r=await Auth.recoveryApi(a,{requestId:id,note:note[id]||''});
  if(a==='approve')setCode({id:r.userId,code:r.code,exp:r.expiresAt,why:'Recovery approved. One-time '+(r.purpose==='SETUP'?'setup':'recovery')+' code'});else setOk(a==='reject'?'Request rejected.':'Request cancelled.');await load()}catch(x:any){setE(x.message)}setBusy(false)};
 const st:Record<string,string>={PENDING:'',APPROVED:'g',REJECTED:'r',COMPLETED:'g',EXPIRED:'r'};
 const list=rows.filter(r=>(!fs||r.status===fs)&&(!q||(r.user_code_entered+' '+(r.full_name||'')+' '+r.role+' '+r.request_type).toLowerCase().includes(q.toLowerCase())));
 return <><Msg e={e} m={ok}/>{code&&<CodeCard c={code} onHide={()=>setCode(null)}/>}
 <div className="card scroll"><h3>Password recovery requests and history</h3><p style={{fontSize:13,color:'var(--mut)'}}>Verify the person's identity yourself before approving. Approval creates a single-use code (recovery: 60 minutes, first-time setup: 72 hours); completing it signs the account out everywhere. The Owner decides staff requests, a platform administrator decides Admin requests, and nobody approves their own request.</p>
 <div className="row"><select value={fs} onChange={x=>setFs(x.target.value)}><option value="">All statuses</option>{Object.keys(st).map(k=><option key={k}>{k}</option>)}</select><input placeholder="Search User ID, name, role" value={q} onChange={x=>setQ(x.target.value)}/><button className="btn alt" onClick={load}>Refresh</button></div>
 <table><thead><tr><th>Requested</th><th>User ID</th><th>Name / role</th><th>Type</th><th>Status</th><th>Decided</th><th>Completed</th><th>Actions</th></tr></thead><tbody>{list.map(r=><tr key={r.id}><td>{when(r.requested_at)}</td><td><b>{r.user_code_entered}</b></td><td>{r.full_name||'-'}<br/><small>{r.role}</small></td><td>{r.request_type}</td><td><span className={'pill '+(st[r.status]||'')}>{r.status}</span></td><td>{when(r.decided_at)}{r.decided_by&&<><br/><small>by {r.decided_by}</small></>}</td><td>{when(r.completed_at)}</td>
 <td>{r.status==='PENDING'&&<div className="row"><input placeholder="Note (optional)" value={note[r.id]||''} onChange={x=>setNote({...note,[r.id]:x.target.value})}/><button className="btn" disabled={busy} onClick={()=>act('approve',r.id)}>Approve</button><button className="btn red" disabled={busy} onClick={()=>act('reject',r.id)}>Reject</button></div>}
  {r.status==='APPROVED'&&<button className="btn alt" disabled={busy} onClick={()=>act('cancel',r.id)}>Withdraw approval</button>}</td></tr>)}</tbody></table>{!list.length&&<Empty/>}</div></>}
const SECTION:Record<string,string>={tx:'Transactions',attendance:'Attendance',stock:'Stock & deliveries',nozzle:'Nozzle readings',shift:'Shifts',recon:'Reconciliation',correction:'Corrections',expense:'Expenses',audit:'Audit',staff:'Staff',rate:'Fuel rates',settings:'Settings',accounts:'Account management',platform:'Platform administration',content:'Website control center',data:'Data import / erase'};
const ACTION=(k:string)=>{const a=k.split('.').slice(1).join('.');return /read|view/.test(a)?'View':/add|create|clock|dip|delivery|reading|mark|request|assign/.test(a)?'Add / record':/edit|change|manage|settings/.test(a)?'Edit / manage':/review|approve|close|publish/.test(a)?'Approve / review':'Other'};
function Roles(){
 const [perms,setPerms]=useState<any[]>([]),[rp,setRp]=useState<Set<string>>(new Set()),[e,setE]=useState(''),[ok,setOk]=useState(''),[role,setRole]=useState(''),[q,setQ]=useState('');
 const load=useCallback(async()=>{try{const [p,r]=await Promise.all([supabase.from('permissions').select('key,label,locked').order('key'),supabase.from('role_permissions').select('role,permission')]);if(p.error)throw p.error;if(r.error)throw r.error;setPerms(p.data||[]);setRp(new Set((r.data||[]).map((x:any)=>x.role+'|'+x.permission)))}catch(x:any){setE(x.message)}},[]);useEffect(()=>{load()},[load]);
 const toggle=async(r:string,perm:string,allow:boolean)=>{setE('');setOk('');try{await Auth.permsApi('set-role-permission',{role:r,permission:perm,allow});setOk('Saved. Applies immediately to everyone with this role.');await load()}catch(x:any){setE(x.message)}};
 const roles=role?[role]:ROLES;const list=perms.filter(p=>!q||(p.label+' '+p.key).toLowerCase().includes(q.toLowerCase()));let last='';
 return <><Msg e={e} m={ok}/><div className="card scroll"><div className="row"><h3 style={{flex:1}}>Role permissions</h3><select value={role} onChange={x=>setRole(x.target.value)}><option value="">All roles</option>{ROLES.map(r=><option key={r}>{r}</option>)}</select><input placeholder="Search permission" value={q} onChange={x=>setQ(x.target.value)}/></div><p style={{fontSize:13,color:'var(--mut)'}}><Lock size={13} style={{verticalAlign:'-2px'}}/> locked permissions are fixed by design (owner-only money and settings, platform administration) and cannot be edited. The Owner has business-management permissions but no platform-administrator privileges. Platform permissions of individual Admins are set per account (Users & accounts &gt; Permissions).</p>
 <table><thead><tr><th>Permission</th><th>Type</th>{roles.map(r=><th key={r}>{r}</th>)}</tr></thead><tbody>{list.map(p=>{const sec=SECTION[p.key.split('.')[0]]||'Other',hdr=sec!==last;last=sec;return <>{hdr&&<tr key={'h'+sec}><td colSpan={2+roles.length} style={{background:'var(--bp-blue-l)',fontWeight:700}}>{sec}</td></tr>}<tr key={p.key}><td style={{whiteSpace:'normal'}}>{p.label}{p.locked&&<> <Lock size={13} style={{verticalAlign:'-2px'}} aria-label="locked"/></>}<br/><small style={{color:'var(--mut)'}}>{p.key}</small></td><td><small>{ACTION(p.key)}</small></td>
 {roles.map(r=>{const on=rp.has(r+'|'+p.key),dis=p.locked||r==='ADMIN';return <td key={r}><input type="checkbox" style={{width:'auto'}} checked={on} disabled={dis} onChange={x=>toggle(r,p.key,x.target.checked)}/></td>})}</tr></>})}</tbody></table></div></>}
const CATS:Record<string,[string,string[]]>={
 logins:['Logins & logouts',['login_success','logout','idle_logout','session_restored']],
 failed:['Failed logins',['login_failed','login_throttled','token_wrong_code','mfa_failed','mfa_recovery_failed','credential_code_rejected','password_change_failed','recovery_request_unverified']],
 accounts:['Account changes',['account_created','account_edited','user_id_changed','account_activated','account_deactivated','account_deleted','account_restored']],
 passwords:['Passwords & recovery',['recovery_requested','recovery_approved','recovery_rejected','recovery_cancelled','password_recovered','password_changed','setup_completed','token_issued']],
 perms:['Roles & permissions',['role_changed','permission_changed','permission_override_changed']],
 sessions:['Session revocations',['sessions_revoked','session_revoked']],
 mfa:['Two-step verification',['mfa_enrolled','mfa_verified','mfa_failed','mfa_recovered','mfa_reset_by_admin','mfa_codes_generated']]};
const dayEnd=(d:string)=>d?d+'T23:59:59.999':'';
const clean=(s:string)=>s.replace(/[%,()*\\]/g,'').trim();
function csv(name:string,head:string[],rows:any[][]){const q=(v:any)=>{let t=String(v??'');if(/^[=+\-@]/.test(t))t="'"+t;return '"'+t.replace(/"/g,'""')+'"'};
 const b=new Blob([[head,...rows].map(r=>r.map(q).join(',')).join('\n')],{type:'text/csv'});const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)}
function Detail({title,rows,onClose}:{title:string;rows:[string,any][];onClose:()=>void}){
 return <Modal><h3>{title}</h3><div className="scroll"><table><tbody>{rows.map(([k,v])=><tr key={k}><td><b>{k}</b></td><td style={{whiteSpace:'pre-wrap',wordBreak:'break-word'}}>{typeof v==='object'&&v!==null?JSON.stringify(v,null,1):String(v??'-')}</td></tr>)}</tbody></table></div><br/><button className="btn" onClick={onClose}>Close</button></Modal>}
function Filters({f,set,cats,sev}:{f:any;set:(x:any)=>void;cats?:boolean;sev?:boolean}){
 return <div className="row" style={{flexWrap:'wrap'}}>
  {cats&&<select value={f.cat} onChange={e=>set({...f,cat:e.target.value})}><option value="">All activity</option>{Object.entries(CATS).map(([k,v])=><option key={k} value={k}>{v[0]}</option>)}</select>}
  {sev&&<select value={f.sev} onChange={e=>set({...f,sev:e.target.value})}><option value="">Any severity</option><option value="info">info</option><option value="warn">warn</option><option value="critical">critical</option></select>}
  <input placeholder="User ID" value={f.user} onChange={e=>set({...f,user:e.target.value})} style={{maxWidth:150}}/>
  <input placeholder="Search text" value={f.text} onChange={e=>set({...f,text:e.target.value})}/>
  <label style={{flex:'none',fontSize:12}}>From <input type="date" value={f.from} onChange={e=>set({...f,from:e.target.value})}/></label>
  <label style={{flex:'none',fontSize:12}}>To <input type="date" value={f.to} onChange={e=>set({...f,to:e.target.value})}/></label>
  <button className="btn alt" onClick={()=>set({cat:'',sev:'',user:'',text:'',from:'',to:'',n:200})}>Clear</button></div>}
const F0={cat:'',sev:'',user:'',text:'',from:'',to:'',n:200};
function Security(){
 const [tab,setTab]=useState('overview'),[rows,setRows]=useState<any[]>([]),[e,setE]=useState(''),[ok,setOk]=useState(''),[busy,setBusy]=useState(false),[f,setF]=useState<any>(F0),[sum,setSum]=useState<any>(null),[det,setDet]=useState<any>(null);
 const load=useCallback(async()=>{setBusy(true);setE('');setRows([]);try{
  if(tab==='overview'){const {data,error}=await supabase.rpc('admin_security_summary');if(error)throw error;setSum(data)}
  else if(tab==='events'){let qy=supabase.from('security_events').select('id,created_at,event,severity,user_code,detail').order('id',{ascending:false}).limit(f.n);
   if(f.cat)qy=qy.in('event',CATS[f.cat][1]);if(f.sev)qy=qy.eq('severity',f.sev);if(f.user.trim())qy=qy.ilike('user_code','%'+clean(f.user)+'%');if(f.from)qy=qy.gte('created_at',f.from);if(f.to)qy=qy.lte('created_at',dayEnd(f.to));
   const {data,error}=await qy;if(error)throw error;setRows(data||[])}
  else if(tab==='login'||tab==='failed'){const {data,error}=await supabase.rpc('admin_login_activity',{p_limit:500});if(error)throw error;
   setRows((data||[]).filter((r:any)=>(tab==='login'||(!r.success&&r.kind==='login'))&&(!f.user.trim()||String(r.user_code).toLowerCase().includes(f.user.trim().toLowerCase()))&&(!f.from||r.at>=f.from)&&(!f.to||r.at<=dayEnd(f.to))))}
  else if(tab==='sessions'){/* shown by <AdminSessions/> (Edge Function, with device details, history and alerts) */}
  else{let qy=supabase.from('profiles').select('id,user_code,full_name,role,status,updated_at,last_login_at').in('status',['DISABLED','LOGIN_DELETED','REMOVED','PENDING_SETUP']).order('updated_at',{ascending:false}).limit(f.n);
   if(f.user.trim())qy=qy.ilike('user_code','%'+clean(f.user)+'%');const {data,error}=await qy;if(error)throw error;setRows(data||[])}
 }catch(x:any){setE(x.message)}setBusy(false)},[tab,f.cat,f.sev,f.user,f.from,f.to,f.n]);useEffect(()=>{const t=setTimeout(load,250);return()=>clearTimeout(t)},[load]);
 const T=(k:string,l:string)=><button className={'btn '+(tab===k?'':'alt')} onClick={()=>{setTab(k);setF({...F0})}}>{l}</button>;
 const rv=async(r:any,all:boolean)=>{if(!window.confirm(all?'Sign this account out everywhere?':'End this session?'))return;setE('');setOk('');try{await Auth.accountsApi(all?'revoke-sessions':'revoke-session',{profileId:r.profile_id||r.id,sessionId:r.session_id});setOk('Session revoked.');load()}catch(x:any){setE(x.message)}};
 const shown=rows.filter(r=>!f.text.trim()||JSON.stringify(r).toLowerCase().includes(f.text.trim().toLowerCase()));
 const card=(l:string,v:any,bad?:boolean)=><div className="card" style={{flex:'1 1 150px',margin:0}}><small style={{color:'var(--mut)'}}>{l}</small><h2 style={{margin:'4px 0',color:bad&&Number(v)>0?'var(--warn)':undefined}}>{v??'-'}</h2></div>;
 return <><div className="card row" style={{flexWrap:'wrap'}}>{T('overview','Overview')}{T('events','Security events')}{T('login','Login activity')}{T('failed','Failed logins')}{T('sessions','Active sessions')}{T('accounts','Disabled & pending accounts')}<button className="btn alt" onClick={load} disabled={busy}>Refresh</button></div>
 <Msg e={e} m={ok}/>
 {tab==='sessions'&&<AdminSessions/>}
 {tab==='overview'&&<div className="row" style={{flexWrap:'wrap',alignItems:'stretch'}}>{sum&&<>{card('Sign-ins (24 h)',sum.logins24h)}{card('Failed sign-ins (24 h)',sum.failed24h,true)}{card('Active sessions',sum.activeSessions)}{card('Disabled accounts',sum.disabledAccounts,true)}{card('Deleted / removed',sum.deletedAccounts)}{card('Awaiting setup',sum.pendingSetup)}{card('Recovery requests pending',sum.pendingRecovery,true)}{card('Critical events (7 d)',sum.critical7d,true)}{card('Active Admins',sum.admins)}{card('Active Owners',sum.owners)}</>}{busy&&<p>Loading…</p>}</div>}
 {tab!=='overview'&&tab!=='sessions'&&<div className="card"><Filters f={f} set={setF} cats={tab==='events'} sev={tab==='events'}/></div>}
 {tab!=='overview'&&tab!=='sessions'&&<div className="card scroll">{busy?<p>Loading…</p>:<>
  <div className="row"><small style={{color:'var(--mut)',flex:1}}>{shown.length} record(s)</small>{tab==='events'&&<button className="btn alt" onClick={()=>csv('security-events.csv',['Time','Event','Severity','User ID','Detail'],shown.map(r=>[r.created_at,r.event,r.severity,r.user_code,JSON.stringify(r.detail||'')]))}>Export CSV</button>}</div>
  <table><thead>{tab==='events'?<tr><th>Time</th><th>Event</th><th>Severity</th><th>User ID</th><th>Detail</th></tr>:tab==='sessions'?<tr><th>User</th><th>Role</th><th>Started</th><th>Last refresh</th><th>Device</th><th></th></tr>:tab==='accounts'?<tr><th>User ID</th><th>Name</th><th>Role</th><th>Status</th><th>Changed</th><th>Last login</th></tr>:<tr><th>Time</th><th>Type</th><th>User ID entered</th><th>Result</th><th>Network id</th></tr>}</thead>
  <tbody>{shown.map((r,i)=>tab==='events'?<tr key={r.id||i} style={{cursor:'pointer'}} onClick={()=>setDet({title:'Security event #'+r.id,rows:[['Time',when(r.created_at)],['Event',r.event],['Severity',r.severity],['User ID',r.user_code],['Detail',r.detail]]})}><td>{when(r.created_at)}</td><td>{r.event}</td><td><span className={'pill '+(r.severity==='info'?'g':'r')}>{r.severity}</span></td><td>{r.user_code||'-'}</td><td style={{whiteSpace:'normal',fontSize:12}}>{r.detail?JSON.stringify(r.detail):''}</td></tr>
   :tab==='sessions'?<tr key={r.session_id||i}><td>{r.user_code}</td><td>{r.role}</td><td>{when(r.created_at)}</td><td>{when(r.refreshed_at)}</td><td style={{whiteSpace:'normal',fontSize:12}}>{r.user_agent}</td><td><div className="row"><button className="btn alt" onClick={()=>rv(r,false)}>End session</button><button className="btn red" onClick={()=>rv(r,true)}>Sign out everywhere</button></div></td></tr>
   :tab==='accounts'?<tr key={r.id}><td><b>{r.user_code}</b></td><td>{r.full_name}</td><td>{r.role}</td><td><span className={'pill '+(STATUS[r.status]?.[1]||'')}>{STATUS[r.status]?.[0]||r.status}</span></td><td>{when(r.updated_at)}</td><td>{when(r.last_login_at)}</td></tr>
   :<tr key={i}><td>{when(r.at)}</td><td>{r.kind}</td><td>{r.user_code}</td><td><span className={'pill '+(r.success?'g':'r')}>{r.success?'ok':'failed'}</span></td><td>{r.ip_hash}</td></tr>)}</tbody></table>
  {!shown.length&&<Empty/>}{(tab==='events'||tab==='accounts')&&rows.length>=f.n&&<button className="btn alt" onClick={()=>setF({...f,n:f.n+200})}>Load more</button>}</>}</div>}
 {det&&<Detail title={det.title} rows={det.rows} onClose={()=>setDet(null)}/>}</>}
function AuditPanel(){
 const [rows,setRows]=useState<any[]>([]),[e,setE]=useState(''),[f,setF]=useState<any>({...F0,cat:''}),[det,setDet]=useState<any>(null),[busy,setBusy]=useState(false);
 const AC:Record<string,[string,string[]]>={created:['Accounts created / restored',['created','restored']],edited:['Edits & User ID changes',['edited','user id changed','role changed']],pw:['Passwords & recovery',['password','recovery','setup code','one-time']],perm:['Permission changes',['permission','role permission']],sess:['Session revocations',['session']],del:['Deactivations & deletions',['deactivated','activated','DELETE']]};
 const load=useCallback(async()=>{setBusy(true);setE('');try{let qy=supabase.from('account_audit').select('id,created_at,actor_code,action,target_code,detail').order('id',{ascending:false}).limit(f.n);
  if(f.cat)qy=qy.or(AC[f.cat][1].map(k=>'action.ilike.%'+clean(k)+'%').join(','));
  if(f.user.trim()){const u=clean(f.user);qy=qy.or('actor_code.ilike.%'+u+'%,target_code.ilike.%'+u+'%')}
  if(f.from)qy=qy.gte('created_at',f.from);if(f.to)qy=qy.lte('created_at',dayEnd(f.to));
  const {data,error}=await qy;if(error)throw error;setRows(data||[])}catch(x:any){setE(x.message)}setBusy(false)},[f.cat,f.user,f.from,f.to,f.n]);
 useEffect(()=>{const t=setTimeout(load,250);return()=>clearTimeout(t)},[load]);
 const r=rows.filter(x=>!f.text.trim()||JSON.stringify(x).toLowerCase().includes(f.text.trim().toLowerCase()));
 return <><Msg e={e}/><div className="card"><div className="row"><h3 style={{flex:1}}>Audit log (read-only, append-only)</h3><button className="btn alt" onClick={()=>csv('audit-log.csv',['Time','By','Action','Account','Detail'],r.map(x=>[x.created_at,x.actor_code||'system',x.action,x.target_code,JSON.stringify(x.detail||'')]))}>Export CSV</button></div>
  <div className="row" style={{flexWrap:'wrap'}}><select value={f.cat} onChange={x=>setF({...f,cat:x.target.value})}><option value="">All administrator actions</option>{Object.entries(AC).map(([k,v])=><option key={k} value={k}>{v[0]}</option>)}</select>
  <input placeholder="Actor or account User ID" value={f.user} onChange={x=>setF({...f,user:x.target.value})}/><input placeholder="Search text" value={f.text} onChange={x=>setF({...f,text:x.target.value})}/>
  <label style={{flex:'none',fontSize:12}}>From <input type="date" value={f.from} onChange={x=>setF({...f,from:x.target.value})}/></label><label style={{flex:'none',fontSize:12}}>To <input type="date" value={f.to} onChange={x=>setF({...f,to:x.target.value})}/></label>
  <button className="btn alt" onClick={()=>setF({...F0})}>Clear</button></div></div>
 <div className="card scroll">{busy?<p>Loading…</p>:<><small style={{color:'var(--mut)'}}>{r.length} record(s). Click a row for details.</small><table><thead><tr><th>Time</th><th>By</th><th>Action</th><th>Account</th></tr></thead><tbody>{r.map(x=><tr key={x.id} style={{cursor:'pointer'}} onClick={()=>setDet({title:'Audit record #'+x.id,rows:[['Time',when(x.created_at)],['Done by',x.actor_code||'system'],['Action',x.action],['Account',x.target_code||'-'],['Detail',x.detail]]})}><td>{when(x.created_at)}</td><td>{x.actor_code||'system'}</td><td style={{whiteSpace:'normal'}}>{x.action}</td><td>{x.target_code||'-'}</td></tr>)}</tbody></table>{!r.length&&<Empty/>}{rows.length>=f.n&&<button className="btn alt" onClick={()=>setF({...f,n:f.n+200})}>Load more</button>}</>}</div>
 {det&&<Detail title={det.title} rows={det.rows} onClose={()=>setDet(null)}/>}</>}
function MySecurity(){
 const [left,setLeft]=useState<number|null>(null),[codes,setCodes]=useState<string[]|null>(null),[e,setE]=useState(''),[b,setB]=useState(false);
 useEffect(()=>{Auth.mfaApi('status').then(r=>setLeft(r.codesLeft)).catch(x=>setE(x.message))},[]);
 const gen=async()=>{if(left&&!window.confirm('This replaces your remaining recovery codes. Continue?'))return;setB(true);setE('');try{const r=await Auth.mfaApi('recovery-codes');setCodes(r.codes);setLeft(r.codes.length)}catch(x:any){setE(x.message)}setB(false)};
 return <div className="card" style={{maxWidth:560}}><h3>Two-step verification</h3><Msg e={e}/><p style={{fontSize:13}}>Your account is protected by an authenticator app. Recovery codes let you remove a lost authenticator (with your password) and re-enrol. Keep them offline.</p>
 <p>Unused recovery codes: <b>{left===null?'…':left}</b></p>{codes&&<div className="card"><p style={{fontSize:13}}>Shown only once. Store them somewhere safe.</p><pre style={{userSelect:'all',fontSize:14}}>{codes.join('\n')}</pre><button className="btn alt" onClick={()=>setCodes(null)}>I have saved them</button></div>}
 <button className="btn" disabled={b} onClick={gen}>{left?'Regenerate recovery codes':'Generate recovery codes'}</button></div>}
export function AdminDashboard({u}:{u:User}){
 const [tab,setTab]=useState('overview');
 const T=(k:string,l:string)=><button className={'btn '+(tab===k?'':'alt')} onClick={()=>setTab(k)}>{l}</button>;
 return <><h1>Admin Dashboard</h1><p style={{color:'var(--mut)'}}>Platform administration for {u.name}. Every action is re-authorised on the server, requires two-step verification, and is written to the audit log. Passwords can never be viewed.</p>
 <div className="card row" style={{flexWrap:'wrap'}}>{T('overview','Overview')}{T('users','Users & accounts')}{D.can(u,'platform.recovery')&&T('approvals','Approval Center')}{T('recovery','Password recovery')}{T('roles','Roles & permissions')}{T('security','Security monitoring')}{D.can(u,'platform.security')&&T('health','System health')}{T('audit','Audit log')}{T('backup','Backup & Recovery')}{T('me','My security')}{T('mysessions','My sessions')}{T('import','Import accounts')}</div>
 {tab==='overview'&&<AdminOverview u={u} go={setTab}/>}{tab==='users'&&<UsersPanel u={u} staffOnly={false}/>}{tab==='approvals'&&D.can(u,'platform.recovery')&&<ApprovalCenter/>}{tab==='recovery'&&<Recovery/>}{tab==='roles'&&<Roles/>}{tab==='security'&&<Security/>}{tab==='health'&&D.can(u,'platform.security')&&<SystemHealth/>}{tab==='audit'&&<AuditPanel/>}{tab==='backup'&&<BackupRecovery u={u}/>}{tab==='me'&&<MySecurity/>}{tab==='mysessions'&&<MySessions u={u}/>}{tab==='import'&&<AccountImport/>}</>}
// Shown to accounts that require two-step verification until the session reaches aal2.
export function MfaGate({u,onDone,onLogout}:{u:User;onDone:()=>void;onLogout:()=>void}){
 const [step,setStep]=useState<'load'|'enroll'|'verify'|'codes'|'lost'>('load'),[factor,setFactor]=useState(''),[qr,setQr]=useState(''),[secret,setSecret]=useState(''),[code,setCode]=useState(''),[e,setE]=useState(''),[b,setB]=useState(false),[codes,setCodes]=useState<string[]>([]);
 const [lost,setLost]=useState({id:u.id,pw:'',code:''}),[info,setInfo]=useState('');
 const init=useCallback(async()=>{setE('');try{const {data,error}=await supabase.auth.mfa.listFactors();if(error)throw error;
  const ver=(data?.totp||[]).find((f:any)=>f.status==='verified');
  for(const f of (data?.all||[]))if(f.factor_type==='totp'&&f.status==='unverified')await supabase.auth.mfa.unenroll({factorId:f.id}); // clear abandoned enrolments
  if(ver){setFactor(ver.id);setStep('verify')}else{const r=await supabase.auth.mfa.enroll({factorType:'totp',friendlyName:'Authenticator '+new Date().toISOString().slice(0,10)});if(r.error)throw r.error;setFactor(r.data.id);setQr(r.data.totp.qr_code);setSecret(r.data.totp.secret);setStep('enroll')}}catch(x:any){setE(x.message)}},[]);
 useEffect(()=>{init()},[init]);
 const verify=async(ev:any)=>{ev.preventDefault();setB(true);setE('');try{const c=await supabase.auth.mfa.challenge({factorId:factor});if(c.error)throw c.error;const v=await supabase.auth.mfa.verify({factorId:factor,challengeId:c.data.id,code:code.trim()});
  if(v.error){Auth.clientEvent('mfa_failed');throw new Error('That code was not accepted. Check your authenticator and try again.')}
  Auth.clientEvent(step==='enroll'?'mfa_enrolled':'mfa_verified');await supabase.auth.refreshSession();
  if(step==='enroll'){const r=await Auth.mfaApi('recovery-codes');setCodes(r.codes);setStep('codes')}else onDone()}catch(x:any){setE(x.message)}setB(false);setCode('')};
 const recover=async(ev:any)=>{ev.preventDefault();setB(true);setE('');try{await Auth.mfaApi('recover',{userId:lost.id,password:lost.pw,code:lost.code});setInfo('Authenticator removed. Sign in again and enrol a new one.');setTimeout(onLogout,1500)}catch(x:any){setE(x.message)}setB(false)};
 return <div className="login"><div className="card" style={{width:'min(440px,94vw)'}}><div className="row" style={{justifyContent:'center'}}><Logo/><h1 style={{margin:0,flex:'none'}}>Two-step verification</h1></div>
 {step==='load'&&!e&&<p>Loading…</p>}{e&&<div className="err">{e}</div>}{info&&<div className="ok">{info}</div>}
 {step==='enroll'&&<form onSubmit={verify}><p style={{fontSize:13}}>{u.id}, set up your authenticator app. Scan this code (or type the key), then enter the 6-digit code it shows.</p><div style={{textAlign:'center'}}>{qr&&<img src={qr} alt="QR code" width={180} height={180}/>}</div><p style={{fontSize:12,textAlign:'center'}}>Key: <code style={{userSelect:'all'}}>{secret}</code></p>
  <label>6-digit code</label><input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={x=>setCode(x.target.value)} autoFocus required/><br/><br/><button className="btn" style={{width:'100%'}} disabled={b}>Verify and continue</button></form>}
 {step==='verify'&&<form onSubmit={verify}><p style={{fontSize:13}}>{u.id}, enter the 6-digit code from your authenticator app.</p><label>6-digit code</label><input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={x=>setCode(x.target.value)} autoFocus required/><br/><br/><button className="btn" style={{width:'100%'}} disabled={b}>Verify</button>
  <p style={{textAlign:'center',fontSize:13}}><a href="#" onClick={x=>{x.preventDefault();setStep('lost')}}>Lost my authenticator</a></p></form>}
 {step==='codes'&&<><p style={{fontSize:13}}>Save these one-time recovery codes now. They are shown only once and let you recover access if you lose your authenticator.</p><pre style={{userSelect:'all',fontSize:14}}>{codes.join('\n')}</pre><button className="btn" style={{width:'100%'}} onClick={onDone}>I have saved them, continue</button></>}
 {step==='lost'&&<form onSubmit={recover}><p style={{fontSize:13}}>Enter your User ID, password and one unused recovery code. Another administrator can also reset your authenticator.</p><label>User ID</label><input value={lost.id} onChange={x=>setLost({...lost,id:x.target.value})} required/><label>Password</label><input type="password" value={lost.pw} onChange={x=>setLost({...lost,pw:x.target.value})} required/><label>Recovery code</label><input value={lost.code} onChange={x=>setLost({...lost,code:x.target.value})} required/><br/><br/><button className="btn" style={{width:'100%'}} disabled={b}>Remove authenticator</button><p style={{textAlign:'center',fontSize:13}}><a href="#" onClick={x=>{x.preventDefault();setStep('verify')}}>Back</a></p></form>}
 <p style={{textAlign:'center',fontSize:13}}><a href="#" onClick={x=>{x.preventDefault();onLogout()}}>Sign out</a></p></div></div>}
