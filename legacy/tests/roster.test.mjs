// Client-side support for account management: roster mirror, ID rename carries history, removed staff leave active listings, employee isolation for any number of employees.
import test from 'node:test';import assert from 'node:assert/strict';
const mk=()=>{const m=new Map();return{getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)}};
globalThis.localStorage=mk();globalThis.sessionStorage=mk();
const D=await import('../../src/db.ts');await D.initDb();
const srv=(id,role='EMPLOYEE',name='Staff '+id)=>({id,name,role,title:'Fuel Attendant',shift:'Morning',active:true,phone:'',hash:''});
const acct=(id,status='ACTIVE',role='EMPLOYEE')=>({user_id:id,role,display_name:'Staff '+id,status});
test('syncRoster mirrors server accounts: new employees appear without code changes; removed ones leave active listings; disabled are inactive',()=>{
 D.syncRoster([acct('OWN001','ACTIVE','OWNER'),acct('EMP001'),acct('EMP002'),acct('EMP105'),acct('EMP106','DISABLED'),acct('EMP107','REMOVED'),acct('EMP108','LOGIN_DELETED')]);
 const u=D.get().users,by=id=>u.find(x=>x.id===id);
 assert.ok(by('EMP105'),'new employee shows up');assert.equal(by('EMP105').shift,'Morning');assert.equal(by('EMP106').active,false);assert.equal(by('EMP107'),undefined,'never-seen removed account is not added');
 assert.equal(by('EMP108').loginDeleted,true);assert.equal(by('EMP108').active,false);
 D.syncRoster([acct('EMP002','REMOVED')]);assert.equal(by('EMP002').removed,true);assert.equal(by('EMP002').active,false);assert.ok(by('EMP002'),'record kept, only flagged');
 D.syncRoster([acct('EMP002','ACTIVE')]);assert.equal(by('EMP002').removed,false)});
test('same dashboard code, each employee sees only own data (EMP001, EMP105 and 100 more)',()=>{
 D.get().rates.Petrol=100;const ids=['EMP001','EMP105',...Array.from({length:100},(_,i)=>'EMP'+(200+i))];
 for(const id of ids){D.setSession(srv(id));D.addTx(D.session(),{vehicle:'Bike',reg:'',fuel:'Petrol',nozzle:'P01',mode:'amount',value:100,pay:'Cash',notes:'',key:'k-'+id})}
 for(const id of ids){D.setSession(srv(id));const l=D.listTxs(D.session());assert.equal(l.length,1);assert.equal(l[0].empId,id)}
 D.setSession(srv('OWN001','OWNER'));assert.equal(D.listTxs(D.session()).length,ids.length)});
test('Change User ID carries sales, attendance, audit and roster to the new ID; nothing is lost',()=>{
 const before=D.get().txs.length;D.setSession(srv('EMP001'));D.clock(D.session(),'in');
 D.renameUserLocal('emp001','EMP901');const d=D.get();
 assert.equal(d.txs.length,before);assert.ok(d.txs.some(t=>t.empId==='EMP901'));assert.ok(!d.txs.some(t=>t.empId==='EMP001'));assert.ok(d.att.some(a=>a.empId==='EMP901'));assert.ok(d.audit.some(a=>a.user==='EMP901'));
 assert.ok(d.users.some(x=>x.id==='EMP901'));assert.ok(!d.users.some(x=>x.id==='EMP001'));
 assert.ok(d.txs.every(t=>/^TXN-/.test(t.id)),'transaction numbers untouched');
 D.setSession(srv('EMP901'));assert.equal(D.listTxs(D.session()).length,1)});
test('a temporary-password session flag is carried from the server user',()=>{D.setSession({...srv('EMP105'),mustChange:true});assert.equal(D.session().mustChange,true);D.setSession(srv('EMP105'));assert.equal(D.session().mustChange,false)});
