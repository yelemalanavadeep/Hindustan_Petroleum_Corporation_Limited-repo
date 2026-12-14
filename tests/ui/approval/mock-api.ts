// Stateful stand-in for the Supabase client and admin-recovery function. It mirrors the SQL rules of migrations 0021/0022
// (pending-only decisions, reason >= 5, no self decisions, permission, audit history) so the real component is driven end to end.
type H={event:string;at:string|null;by?:string;comment?:string|null;reason?:string|null};
const cfg=(window as any).__cfg||{};const st:any=(window as any).__db=(window as any).__db||{rows:JSON.parse(JSON.stringify(cfg.rows||[])),calls:[],audit:JSON.parse(JSON.stringify(cfg.audit||[]))};
const me=cfg.me||'ADM1',perms:string[]=cfg.perms||['platform.recovery'];
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
const iso=()=>new Date().toISOString();
const err=(m:string,code?:string)=>{const e:any=new Error(m);e.code=code;return e};
const listeners:Function[]=[];(window as any).__emit=()=>listeners.forEach(f=>f());
const hist=(r:any):H[]=>{const h:H[]=[{event:'Requested',at:r.requested_at,by:r.user_code_entered}];for(const a of st.audit.filter((a:any)=>a.request===r.id))h.push({event:a.decision==='APPROVED'?'Approved':a.decision==='REJECTED'?'Rejected':'Approval withdrawn',at:a.at,by:a.by,comment:a.comment,reason:a.reason});
 if(r.completed_at)h.push({event:'Completed by user',at:r.completed_at,by:r.user_code_entered});return h};
const view=(r:any)=>({...r,history:hist(r)});
export async function recoveryApi(action:string,b:any={}){
 st.calls.push({action,...b});await sleep(cfg.delay||0);
 if(cfg.netFail&&(window as any).__netFail!==false){const e:any=new Error('Cannot reach the server. Check your connection.');e.code='NETWORK';throw e}
 if(cfg.dbFail&&(window as any).__dbFail!==false)throw err('Something went wrong. Please try again.','INTERNAL');
 if(!perms.includes('platform.recovery'))throw err('You do not have permission to do this.','FORBIDDEN');
 const mine=st.rows.filter((r:any)=>r.user_code_entered!==me);
 if(action==='center')return{requests:mine.map(view).sort((a:any,b:any)=>b.requested_at.localeCompare(a.requested_at))};
 if(action==='stats'){const c=(f:(r:any)=>boolean)=>mine.filter(f).length,pend=mine.filter((r:any)=>r.status==='PENDING');
  return{stats:{pending:pend.length,approved:c(r=>['APPROVED','COMPLETED'].includes(r.status)),rejected:c(r=>r.status==='REJECTED'),expired:c(r=>r.status==='EXPIRED'),total:mine.length,decidedToday:c(r=>!!r.decided_at&&r.decided_at.slice(0,10)===iso().slice(0,10)),oldestPending:pend.length?pend.map((r:any)=>r.requested_at).sort()[0]:null}}}
 const r=st.rows.find((x:any)=>x.id===b.requestId);if(!r||r.user_code_entered===me)throw err('You do not have permission to do this.','FORBIDDEN');
 if(action==='decide'){
  if(r.status!=='PENDING')throw err('This request is already '+r.status.toLowerCase()+(r.decided_by?' by '+r.decided_by:'')+'. Refresh the list.','STALE');
  const why=(b.reason||'').trim();if(!b.approve&&why.length<5)throw err('Rejection reason is required.','VALIDATION');
  r.status=b.approve?'APPROVED':'REJECTED';r.decided_by=me;r.decided_at=iso();r.admin_comment=(b.comment||'').trim()||null;r.rejection_reason=b.approve?null:why;
  st.audit.push({request:r.id,decision:r.status,at:r.decided_at,by:me,comment:r.admin_comment,reason:r.rejection_reason});
  (window as any).__emit();return b.approve?{userId:r.user_code_entered,purpose:r.request_type==='SETUP'?'SETUP':'RECOVERY',code:'ABCD-EFGH-JKMN-PQRS-TVWX',expiresAt:new Date(Date.now()+36e5).toISOString()}:{ok:true}}
 if(action==='withdraw'){if(r.status!=='APPROVED')throw err('Only an approved, unused request can be withdrawn (this one is '+r.status.toLowerCase()+')','STALE');
  const why=(b.reason||'').trim();if(why.length<5)throw err('Reason is required.','VALIDATION');
  r.status='REJECTED';r.withdrawn=true;r.decided_by=me;r.decided_at=iso();r.rejection_reason=why;st.audit.push({request:r.id,decision:'WITHDRAWN',at:r.decided_at,by:me,reason:why});(window as any).__emit();return{ok:true}}
 throw err('Unknown action.','BAD_ACTION')}
// minimal supabase realtime stand-in: channel().on().subscribe() -> events from window.__emit()
export const supabase={channel:(_n:string)=>{const c:any={on:(_e:string,_f:any,cb:Function)=>{listeners.push(cb);return c},subscribe:(f:Function)=>{setTimeout(()=>f('SUBSCRIBED'),0);return c}};return c},removeChannel:(_c:any)=>{}};
