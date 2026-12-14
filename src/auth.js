// Browser client for authentication. Holds NO passwords and makes NO role decisions: identity, role, permissions and account status come from the server.
import {supabase,fn} from './api';
const toSession=s=>s&&supabase.auth.setSession({access_token:s.access_token,refresh_token:s.refresh_token});
export async function login(userId,password){
 const r=await fn('auth-login',{userId:userId.trim(),password});
 const {error}=await supabase.auth.setSession({access_token:r.session.access_token,refresh_token:r.session.refresh_token});
 if(error)throw new Error('Could not start the session. Please try again.');
 return r.user}
// Restores a session after a page refresh. The server re-verifies the account on every restore (a disabled account is signed out here).
export async function me(){
 const {data}=await supabase.auth.getSession();if(!data.session)return null;
 try{const r=await fn('auth-session',{action:'me'});return {...r.user,permissions:r.permissions,aal:r.aal}}
 catch(e){if(e.code==='NETWORK')throw e;await supabase.auth.signOut({scope:'local'}).catch(()=>{});return null}}
export async function logout(){try{await fn('auth-session',{action:'logout'})}catch{}await supabase.auth.signOut({scope:'local'}).catch(()=>{})}
export const requestRecovery=(userId,proof,type)=>fn('auth-credential',{action:'recovery-request',userId:userId.trim(),proof:proof.trim(),type});
export const completeCredential=(userId,code,password)=>fn('auth-credential',{action:'complete',userId:userId.trim(),code,password});
export async function changePassword(current,password){const r=await fn('auth-session',{action:'change-password',current,password});if(r.session)await toSession(r.session);return r}
// ---- administration (every call is re-authorised on the server) ----
export const accountsApi=(action,body={})=>fn('admin-accounts',{action,...body});
export const permsApi=(action,body={})=>fn('admin-permissions',{action,...body});
export const recoveryApi=(action,body={})=>fn('admin-recovery',{action,...body});
export const mfaApi=(action,body={})=>fn('admin-mfa',{action,...body});
export const clientEvent=event=>fn('audit-log',{event}).catch(()=>{});
// ---- session management (own sessions; the server demands a fresh authenticator code, or the password, to end any) ----
export const sessionsApi=(action,body={})=>fn('auth-session',{action,...body});
