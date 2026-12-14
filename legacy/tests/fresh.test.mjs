import test from 'node:test';import assert from 'node:assert/strict';
const mk=()=>{const m=new Map();return{getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)}};
globalThis.localStorage=mk();globalThis.sessionStorage=mk();
localStorage.setItem('bp_db_v1',JSON.stringify({users:[{id:'EMP001'}],txs:[{id:'x'}]}));// old demo store must be purged
const D=await import('../../src/db.ts');await D.initDb();
// Users here stand in for what the SERVER returns after login (id, name, role). No passwords exist client-side.
const SRV={OWN001:{id:'OWN001',name:'PRATHAP YELIMELA',role:'OWNER',title:'Owner',shift:'-',active:true,phone:'',hash:''},MGR001:{id:'MGR001',name:'Manager',role:'MANAGER',title:'Manager',shift:'-',active:true,phone:'',hash:''},ACC001:{id:'ACC001',name:'Accountant',role:'ACCOUNTANT',title:'Accountant',shift:'-',active:true,phone:'',hash:''},EMP001:{id:'EMP001',name:'Employee',role:'EMPLOYEE',title:'Fuel Attendant',shift:'Morning',active:true,phone:'',hash:''}};
const as=id=>{D.setSession(SRV[id]);return D.session()};
const denied=fn=>assert.throws(fn,/Permission denied/);

test('fresh start: no local users at all, no business records, owner name kept, old demo store purged',()=>{const d=D.get();
 assert.equal(localStorage.getItem('bp_db_v1'),null);assert.equal(d.users.length,0);assert.equal(D.session(),null);
 for(const k of ['users','txs','att','deliveries','dips','audit','rateHistory','expenses','nozzleReadings','recon','corrections'])assert.equal(d[k].length,0,k);
 assert.equal(D.settings().owner,'PRATHAP YELIMELA');assert.equal(D.settings().phone,'')});

test('the browser holds no activation state or credentials: there is nothing local that can trigger Create Password',()=>{
 assert.equal(typeof D.needsSetup,'undefined');assert.equal(typeof D.provisionTestAccounts,'undefined');assert.equal(typeof D.login,'undefined');
 for(const id of Object.keys(SRV))as(id);
 const blob=JSON.stringify(D.get());assert.ok(!/pbkdf2|scrypt|password|activ/i.test(blob.replace(/"active":true/g,'')));
 assert.deepEqual(D.get().users.map(u=>u.id),['OWN001','MGR001','ACC001','EMP001']);for(const u of D.get().users)assert.equal(u.hash,'');
 D.setSession(null);assert.equal(D.session(),null)});

test('session role comes from the server user; a stale local role cannot escalate',()=>{
 as('EMP001');D.get().users.find(u=>u.id==='EMP001').role='OWNER';// tampered local roster
 const u=as('EMP001');assert.equal(u.role,'EMPLOYEE');// next server-confirmed login overwrites it
 D.get().users.length=0});

test('all business figures start at zero for every role',()=>{
 for(const id of ['OWN001','MGR001','ACC001','EMP001']){const u=as(id);assert.equal(D.listTxs(u).length,0);assert.equal(D.listAtt(u).length,0)}
 const d=D.get();assert.equal(d.txs.reduce((s,t)=>s+t.amount,0),0);assert.equal(d.expenses.length,0);
 assert.equal(D.stock('Petrol').sold,0);assert.equal(D.stock('Diesel').sold,0);assert.equal(D.stock('Petrol').expected,0)});

test('permission matrix enforced in the data layer (unchanged)',async()=>{
 const o=as('OWN001'),m=as('MGR001'),a=as('ACC001'),e=as('EMP001');
 D.setRate(o,'Petrol',105);for(const u of [m,a,e])denied(()=>D.setRate(u,'Petrol',1));
 const inp={vehicle:'Bike',reg:'',fuel:'Petrol',nozzle:'P01',mode:'amount',value:100,pay:'Cash',notes:''};
 for(const u of [o,m,a])denied(()=>D.addTx(u,{...inp,key:'x'+u.id}));
 for(const u of [o,m,a])denied(()=>D.clock(u,'in'));
 for(const u of [a,e])denied(()=>D.addDelivery(u,{supplier:'S',ref:'',fuel:'Petrol',qty:1,price:0,invoice:'',notes:''}));
 for(const u of [a,e])denied(()=>D.addDip(u,'Petrol',1));
 for(const u of [a,e])denied(()=>D.addReading(u,{nozzle:'P01',date:'2026-01-01',shift:'Morning',open:0,close:1,emp:''}));
 for(const u of [m,a,e]){await assert.rejects(()=>D.addEmployee(u,{id:'zz999',name:'x',shift:'Morning',phone:'',role:'EMPLOYEE'}),/Permission/);
  denied(()=>D.saveSettings(u,{name:'a',owner:'b',lowStock:1}));await assert.rejects(()=>D.toggleUser(u,'EMP001'),/Permission/);await assert.rejects(()=>D.issueResetCode(u,'EMP001'),/Permission/);await assert.rejects(()=>D.resetDemo(u),/Permission/)}
 D.saveExpense(a,{title:'t',amount:1,date:'2026-01-01'});denied(()=>D.saveExpense(e,{title:'t',amount:1,date:'2026-01-01'}));
 D.get().expenses.length=0;
 for(const u of [a,e]){denied(()=>D.reviewCorrection(u,'COR-001','Approved',''));denied(()=>D.reviewRecon(u,'REC-001','Approved',''))}
 for(const u of [o,m,a])denied(()=>D.submitShift(u,{Cash:0,UPI:0,Card:0},''));
 assert.equal(D.get().rates.Petrol,105)});

test('employee sees only own records',()=>{
 const e=as('EMP001');const t=D.addTx(e,{vehicle:'Bike',reg:'',fuel:'Petrol',nozzle:'P01',mode:'amount',value:100,pay:'Cash',notes:'',key:'k1'});
 assert.equal(t.empId,'EMP001');D.get().txs.push({...t,id:'TXN-OTHER',empId:'OTHER',key:'k2'});
 assert.deepEqual(D.listTxs(e).map(x=>x.id),[t.id]);
 assert.equal(D.listTxs(as('OWN001')).length,2);assert.equal(D.listTxs(as('ACC001')).length,2);
 D.get().txs.length=0;D.get().att.length=0;D.get().audit.length=0});
