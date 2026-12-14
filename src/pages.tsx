import {useState,useEffect,useMemo} from 'react';import {Link} from 'react-router-dom';
import {Ch} from './lazyChart';
import * as D from './db';import * as Auth from './auth.js';import {User,Fuel,VEHICLES,PAYMENTS,NOZZLES} from './db';import {Logo} from './App';import {content} from './content';import {EditTx} from './EditTx';
const inr=(n:number)=>'₹'+n.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const L=(n:number)=>n.toLocaleString('en-IN',{maximumFractionDigits:2})+' L';
const dt=(s:string)=>new Date(s).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'});
const sum=(a:any[],f:(x:any)=>number)=>a.reduce((s,x)=>s+f(x),0);
const group=(a:any[],k:(x:any)=>string,v:(x:any)=>number)=>{const m:Record<string,number>={};a.forEach(x=>m[k(x)]=(m[k(x)]||0)+v(x));return Object.entries(m).map(([name,value])=>({name,value:+value.toFixed(2)}))};
const K=({l,v}:{l:string;v:string|number})=><div className="card kpi"><span>{l}</span><b>{v}</b></div>;
type Mode='login'|'setup'|'recover'|'reset';
export function Login({onLogin}:{onLogin:(u?:User)=>void|Promise<void>}){
 const [mode,setMode]=useState<Mode>('login'),[id,setId]=useState(''),[pw,setPw]=useState(''),[pw2,setPw2]=useState(''),[code,setCode]=useState(''),[e,setE]=useState(''),[info,setInfo]=useState(''),[b,setB]=useState(false),[proof,setProof]=useState(''),[type,setType]=useState('FORGOT');
 const go=(m:Mode)=>{setMode(m);setE('');setInfo('');setPw('');setPw2('');setCode('')};
 const submit=async(ev:any)=>{ev.preventDefault();setB(true);setE('');setInfo('');
  try{
   if(mode==='login'){await Auth.login(id,pw);await onLogin()}   // stays busy until the dashboard takes over: no second sign-in
   else if(mode==='recover'){const r=await Auth.requestRecovery(id,proof,type);setInfo(r.message)}
   else{if(pw!==pw2)throw new Error('Passwords do not match.');
    await Auth.completeCredential(id,code,pw);go('login');setInfo(mode==='setup'?'Your password is saved and your account is active. Sign in with your User ID and new password.':'Password updated. Sign in with your new password.')}
  }catch(x:any){setE(x.message)}
  setB(false)};
 const title=mode==='login'?'Sign in':mode==='setup'?'Activate your account':mode==='recover'?'Request login help':'Create a new password';
 return <div className="login"><form className="card" onSubmit={submit}>
  <div className="row" style={{justifyContent:'center'}}><Logo/><h1 style={{margin:0,fontSize:18,textAlign:'center'}}>{content('login.title')}</h1></div>
  <p style={{textAlign:'center',color:'var(--mut)',fontSize:13}}>Smart Fuel Station Management</p>
  <h3 style={{textAlign:'center'}}>{title}</h3>
  <label>User ID</label><input value={id} onChange={x=>setId(x.target.value)} autoFocus required autoCapitalize="off" autoCorrect="off"/>
  {(mode==='setup'||mode==='reset')&&<><label>{mode==='setup'?'One-time setup code (from your administrator)':'One-time recovery code (from your administrator)'}</label><input value={code} onChange={x=>setCode(x.target.value)} autoComplete="off" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX" required/></>}
  {mode!=='recover'&&<><label>{mode==='login'?'Password':'New Password (10+ characters, letters and digits)'}</label><input type="password" value={pw} onChange={x=>setPw(x.target.value)} autoComplete={mode==='login'?'current-password':'new-password'} required/></>}
  {(mode==='setup'||mode==='reset')&&<><label>Confirm New Password</label><input type="password" value={pw2} onChange={x=>setPw2(x.target.value)} autoComplete="new-password" required/></>}
  {mode==='recover'&&<><label>What do you need?</label><select value={type} onChange={x=>setType(x.target.value)}><option value="FORGOT">Forgot password</option><option value="SETUP">Setup code</option><option value="RECOVERY_CODE">Recovery code</option></select>
   <label>Registered phone number (full name if you have no phone on file)</label><input value={proof} onChange={x=>setProof(x.target.value)} required maxLength={60}/>
   <p style={{fontSize:13,color:'var(--mut)'}}>The Owner will be notified. If they approve, they give you a one-time code.</p></>}
  {(mode==='setup'||mode==='reset')&&<p style={{fontSize:13}}><a href="#" onClick={x=>{x.preventDefault();setType(mode==='setup'?'SETUP':'RECOVERY_CODE');go('recover')}}>No code yet? Request one</a></p>}
  {info&&<div className="pill g" style={{whiteSpace:'normal',marginTop:8}}>{info}</div>}{e&&<div className="err">{e}</div>}<br/>
  <button className="btn gold" style={{width:'100%'}} disabled={b}>{b?'Please wait…':mode==='login'?'Sign in':mode==='recover'?'Send request':'Save Password'}</button>
  <p style={{textAlign:'center',fontSize:13}}>{mode==='login'?<><a href="#" onClick={x=>{x.preventDefault();setType('FORGOT');go('recover')}}>Forgot password?</a> · <a href="#" onClick={x=>{x.preventDefault();go('setup')}}>I have a setup code</a> · <a href="#" onClick={x=>{x.preventDefault();go('reset')}}>I have a recovery code</a></>:<a href="#" onClick={x=>{x.preventDefault();go('login')}}>Back to sign in</a>}</p>
 </form></div>}
export function Dashboard({u}:{u:User}){
 const [,f]=useState(0),[range,setRange]=useState('today'),[from,setFrom]=useState(''),[to,setTo]=useState('');
 const [msg,setMsg]=useState('');
 const all=D.listTxs(u),db=D.get(),today=D.dayKey(new Date());
 // one pass over the transactions (was ~40 passes, each building Date objects); recomputed only when the data or the filter changes
 const mgr=useMemo(()=>{if(u.role==='EMPLOYEE')return null;
  const now=new Date(),ago=(n:number)=>D.dayKey(new Date(now.getTime()-n*864e5)),a1=ago(1),a6=ago(6);
  const sel:D.Tx[]=[],byDay=new Map<string,number>(),hrs=new Array(24).fill(0);
  all.forEach(t=>{const k=D.dayKey(new Date(t.ts));byDay.set(k,(byDay.get(k)||0)+t.amount);
   if(range==='today'?k===today:range==='yesterday'?k===a1:range==='week'?k>=a6:range==='month'?k.slice(0,7)===today.slice(0,7):(!from||k>=from)&&(!to||k<=to)){sel.push(t);hrs[new Date(t.ts).getHours()]++}});
  const daily=[...Array(14)].map((_,i)=>{const d=ago(13-i);return{name:d.slice(5),Revenue:+(byDay.get(d)||0).toFixed(2)}});
  return{sel,daily,hourly:hrs.map((n,h)=>({name:h+'h',Transactions:n}))}},[all,u.role,range,from,to,today]);
 if(u.role==='EMPLOYEE'){
  const my=all.filter(t=>D.dayKey(new Date(t.ts))===today),a=db.att.find(x=>x.empId===u.id&&x.date===today);
  const act=async(k:'in'|'out')=>{try{await D.clock(u,k);setMsg('');f(x=>x+1)}catch(e:any){setMsg(e.message)}};
  return <><h1>Welcome, {u.name}</h1><p>Employee ID: {u.id} · Role: {u.title} · Today's Shift: {u.shift}</p>
  <div className="grid"><K l="Attendance" v={a?(a.out?'Completed':'Present'):'Not clocked in'}/><K l="Clock-in" v={a?.in||'-'}/><K l="Clock-out" v={a?.out||'-'}/><K l="Transactions today" v={my.length}/><K l="Vehicles served" v={my.length}/><K l="Litres dispensed" v={L(sum(my,t=>t.litres))}/><K l="Petrol" v={L(sum(my.filter(t=>t.fuel==='Petrol'),t=>t.litres))}/><K l="Diesel" v={L(sum(my.filter(t=>t.fuel==='Diesel'),t=>t.litres))}/><K l="Total sales" v={inr(sum(my,t=>t.amount))}/>
  {PAYMENTS.map(p=><K key={p} l={p+' transactions'} v={my.filter(t=>t.pay===p).length}/>)}</div>
  <div className="card"><h3>Active rates (set by owner)</h3>Petrol {inr(db.rates.Petrol)}/L · Diesel {inr(db.rates.Diesel)}/L</div>
  {D.shiftEnded(u)&&<div className="err">{D.SHIFT_ENDED_MSG}</div>}
  {msg&&<div className="err">{msg}</div>}
  <div className="row"><button className="btn gold" onClick={()=>act('in')}>Clock In</button><button className="btn alt" onClick={()=>act('out')}>Clock Out</button>{D.shiftEnded(u)?null:<Link to="/new"><button className="btn gold" style={{width:'100%'}}>New Fuel Transaction</button></Link>}<Link to="/txs"><button className="btn alt" style={{width:'100%'}}>My Transactions</button></Link><button className="btn alt" onClick={()=>D.showMySummary()}>Today's Summary</button></div></>}
const {sel,daily,hourly}=mgr!;
 const present=db.att.filter(a=>a.date===today&&!a.status).length,emps=db.users.filter(x=>x.role==='EMPLOYEE'&&x.active).length;
 const pay=(p:string)=>sum(sel.filter(t=>t.pay===p),t=>t.amount);
 return <><h1>{u.role==='OWNER'?'Owner':u.role==='MANAGER'?'Manager':'Accountant'} Dashboard</h1>
 <div className="card row"><select value={range} onChange={e=>setRange(e.target.value)}><option value="today">Today</option><option value="yesterday">Yesterday</option><option value="week">This Week (7 days)</option><option value="month">This Month</option><option value="custom">Custom range</option></select>
 {range==='custom'&&<><input type="date" value={from} onChange={e=>setFrom(e.target.value)}/><input type="date" value={to} onChange={e=>setTo(e.target.value)}/></>}</div>
 <div className="grid"><K l="Total Revenue" v={inr(sum(sel,t=>t.amount))}/><K l="Petrol Sold" v={L(sum(sel.filter(t=>t.fuel==='Petrol'),t=>t.litres))}/><K l="Diesel Sold" v={L(sum(sel.filter(t=>t.fuel==='Diesel'),t=>t.litres))}/><K l="Vehicles Served" v={sel.length}/><K l="Employees Present (today)" v={present}/><K l="Employees Absent (today)" v={Math.max(0,emps-present)}/><K l="Cash" v={inr(pay('Cash'))}/><K l="UPI (recorded)" v={inr(pay('UPI'))}/><K l="Card (recorded)" v={inr(pay('Card'))}/><K l="Authorized Credit" v={inr(pay('Authorized Credit'))}/><K l="Expected Petrol Stock" v={L(D.stock('Petrol').expected)}/><K l="Expected Diesel Stock" v={L(D.stock('Diesel').expected)}/>{D.fuels().filter(f=>f!=='Petrol'&&f!=='Diesel').map(f=><K key={f} l={f+' Sold / Expected Stock'} v={L(sum(sel.filter(t=>t.fuel===f),t=>t.litres))+' / '+L(D.stock(f).expected)}/>)}</div>
 <div className="grid2">
 <div className="card"><h3>Daily revenue (14 days)</h3>{!all.length?<Empty/>:<Ch kind="line" data={daily} dataKey="Revenue"/>}</div>
 <div className="card"><h3>Petrol vs Diesel (₹)</h3><Pie2 data={group(sel,t=>t.fuel,t=>t.amount)}/></div>
 <div className="card"><h3>Payment methods (₹)</h3><Pie2 data={group(sel,t=>t.pay,t=>t.amount)}/></div>
 <div className="card"><h3>Vehicle categories</h3><Bar2 data={group(sel,t=>t.vehicle,()=>1)}/></div>
 <div className="card"><h3>Employee sales (₹)</h3><Bar2 data={group(sel,t=>t.empId,t=>t.amount)}/></div>
 <div className="card"><h3>Hourly activity</h3>{!sel.length?<Empty/>:<Ch kind="bar" data={hourly} dataKey="Transactions" fill="#003B70" interval={2} decimals={false}/>}</div></div>
 <div className="grid2"><div className="card"><h3>Recent transactions</h3><TxTable u={u} rows={[...all].reverse().slice(0,8)}/></div>
 <div className="card"><h3>Recent activity</h3><div className="scroll"><table><tbody>{db.audit.slice(0,8).map((a,i)=><tr key={i}><td>{dt(a.ts)}</td><td>{a.user}</td><td>{a.action}</td></tr>)}</tbody></table></div></div></div></>}
const Pie2=({data}:{data:any[]})=>!data.length?<Empty/>:<Ch kind="pie" data={data}/>;
const Bar2=({data}:{data:any[]})=>!data.length?<Empty/>:<Ch kind="bar" data={data} interval={0} fontSize={10}/>;
const TxTable=({rows,u}:{rows:D.Tx[];u?:User})=>{const [ed,setEd]=useState<string|null>(null);const et=ed?D.get().txs.find(x=>x.id===ed):undefined;const ce=(t:D.Tx)=>D.canEditTx(u,t);const showEdit=!!u&&rows.some(ce);
 return <div className="scroll"><table><thead><tr><th>ID</th><th>Time</th><th>Emp</th><th>Vehicle</th><th>Fuel</th><th>Rate</th><th>Litres</th><th>Amount</th><th>Pay</th>{showEdit&&<th></th>}</tr></thead><tbody>{rows.map(t=><tr key={t.id}><td>{t.id}{t.ver?<span title={'Edited '+(t.edited?dt(t.edited):'')} style={{fontSize:10,color:'var(--warn)'}}> (edited)</span>:null}</td><td>{dt(t.ts)}</td><td>{t.empId}</td><td>{t.vehicle} {t.reg}</td><td>{t.fuel}</td><td>{inr(t.rate)}</td><td>{t.litres.toFixed(3)}</td><td>{inr(t.amount)}</td><td>{t.pay}</td>{showEdit&&<td>{ce(t)&&<button className="btn alt" style={{minHeight:30,padding:'4px 10px'}} onClick={()=>setEd(t.id)}>Edit</button>}</td>}</tr>)}{!rows.length&&<tr><td colSpan={showEdit?10:9}>No records available.</td></tr>}</tbody></table>{u&&et&&<EditTx u={u} t={et} onClose={()=>setEd(null)}/>}</div>}
export function NewTx({u}:{u:User}){
 const db=D.get();const [fuel,setFuel]=useState<Fuel>('Petrol'),[vehicle,setV]=useState('Bike'),[reg,setReg]=useState(''),[mode,setMode]=useState<'amount'|'litres'>('amount'),[val,setVal]=useState(''),[pay,setPay]=useState('Cash'),[nz,setNz]=useState('P01'),[disp,setDisp]=useState(''),[notes,setNotes]=useState('');
 const [key,setKey]=useState(()=>crypto.randomUUID()),[err,setErr]=useState(''),[done,setDone]=useState<D.Tx|null>(null),[busy,setBusy]=useState(false);
 const rate=db.rates[fuel]||0,v=+val;
 // never let a bad/zero rate crash the form: calculation errors just mean "no preview yet"
 let c:{litres:number;amount:number}|null=null;if(v>0&&rate>0){try{c=D.calc(mode,v,rate)}catch{c=null}}
 const submit=async()=>{if(busy)return;setBusy(true);setErr('');try{const t=await D.addTx(u,{vehicle,reg,fuel,nozzle:nz,mode,value:v,pay,dispLitres:disp?+disp:undefined,notes,key});setKey(crypto.randomUUID());setDone(t);setVal('');setDisp('');setNotes('');setReg('')}catch(e:any){setErr(e.message)}setTimeout(()=>setBusy(false),800)};
 if(D.shiftEnded(u))return <><h1>New Fuel Transaction</h1><div className="card err" style={{maxWidth:560}}>{D.SHIFT_ENDED_MSG}<div style={{marginTop:10}}><Link to="/txs"><button className="btn alt">My Transactions</button></Link></div></div></>;
 return <><h1>New Fuel Transaction</h1><div className="card" style={{maxWidth:560}}>
 <div className="row"><div><label>Fuel</label><select value={fuel} onChange={e=>{const f=e.target.value as Fuel;setFuel(f);setNz(NOZZLES.find(n=>n.fuel===f)!.id)}}>{D.sellableFuels().map(x=><option key={x}>{x}</option>)}</select></div><div><label>Nozzle</label><select value={nz} onChange={e=>setNz(e.target.value)}>{NOZZLES.filter(n=>n.fuel===fuel).map(n=><option key={n.id} value={n.id}>{n.id} ({n.disp})</option>)}</select></div></div>
 <div className="calc">Active rate: <b>{inr(rate)}</b> per litre</div>
 <div className="row"><div><label>Vehicle type</label><select value={vehicle} onChange={e=>setV(e.target.value)}>{VEHICLES.map(x=><option key={x}>{x}</option>)}</select></div><div><label>Registration (optional)</label><input value={reg} onChange={e=>setReg(e.target.value)}/></div></div>
 <div className="row"><div><label>Customer asks for</label><select value={mode} onChange={e=>setMode(e.target.value as any)}><option value="amount">Amount (₹)</option><option value="litres">Litres</option></select></div><div><label>{mode==='amount'?'Amount (₹)':'Litres'}</label><input type="number" inputMode="decimal" min="0" step="any" value={val} onChange={e=>setVal(e.target.value)}/></div></div>
 {c&&<div className="calc">Litres: <b>{c.litres.toFixed(6)}</b> · Amount: <b>{inr(c.amount)}</b></div>}
 <div className="row"><div><label>Payment</label><select value={pay} onChange={e=>setPay(e.target.value)}>{PAYMENTS.map(x=><option key={x}>{x}</option>)}</select></div><div><label>Dispenser-shown litres (optional)</label><input type="number" step="any" value={disp} onChange={e=>setDisp(e.target.value)}/></div></div>
 <label>Notes</label><textarea value={notes} onChange={e=>setNotes(e.target.value)}/>
 <p style={{fontSize:11,color:'var(--mut)'}}>Litres are calculated, not measured. This demo is not connected to any dispenser.</p>
 {!rate&&<div className="err">No fuel rate has been set for {fuel} yet. Ask the owner to set it on the Fuel Rates page (it then appears here automatically).</div>}{err&&<div className="err">{err}</div>}{done&&<div className="ok">Saved {done.id}: {done.litres.toFixed(3)} L, {inr(done.amount)} at {inr(done.rate)}/L</div>}
 <button className="btn gold" style={{width:'100%'}} disabled={busy||!c||!rate} onClick={submit}>Save Transaction</button></div></>}
export function Txs({u}:{u:User}){
 const [q,setQ]=useState(''),[fuel,setF]=useState(''),[d,setD]=useState('');
 const rows=[...D.listTxs(u)].reverse().filter(t=>(!fuel||t.fuel===fuel)&&(!d||D.dayKey(new Date(t.ts))===d)&&(!q||(t.id+t.empId+t.vehicle+t.reg+t.pay).toLowerCase().includes(q.toLowerCase())));
 const csv=()=>{const h='id,time,employee,vehicle,reg,fuel,rate,litres,amount,payment\n'+rows.map(t=>[t.id,t.ts,t.empId,t.vehicle,t.reg,t.fuel,t.rate,t.litres,t.amount,t.pay].join(',')).join('\n');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([h],{type:'text/csv'}));a.download='transactions.csv';a.click()};
 return <><h1>{u.role==='EMPLOYEE'?'My Transactions':'Transactions'}</h1><div className="card row"><input placeholder="Search" value={q} onChange={e=>setQ(e.target.value)}/><select value={fuel} onChange={e=>setF(e.target.value)}><option value="">All fuels</option>{D.fuels().map(x=><option key={x}>{x}</option>)}</select><input type="date" value={d} onChange={e=>setD(e.target.value)}/><button className="btn alt" onClick={csv}>Download CSV</button></div>
 <div className="card"><p>{rows.length} records · {inr(sum(rows,t=>t.amount))}</p>{!rows.length&&u.role==='EMPLOYEE'&&!D.shiftEnded(u)&&<Link to="/new"><button className="btn">New Transaction</button></Link>}<TxTable u={u} rows={rows.slice(0,200)}/></div></>}
export function Rates({u}:{u:User}){
 const [,f]=useState(0),db=D.get(),[v,setV]=useState<Record<string,string>>({}),[m,setM]=useState(''),[e,setE]=useState('');
 const upd=async(fu:Fuel)=>{setM('');setE('');try{const n=+v[fu];if(!window.confirm(`Change ${fu} rate from ${inr(db.rates[fu])} to ${inr(n)}? Past transactions keep their original rate.`))return;await D.setRateCentral(u,fu,n);setM(fu+' rate updated for all accounts.');setV({});f(x=>x+1)}catch(x:any){setE(x.message)}};
 return <><h1>Fuel Rate Management</h1><p style={{color:'var(--mut)'}}>No rate is active until the owner sets one. Rates are entered by the owner.</p>{m&&<div className="ok">{m}</div>}{e&&<div className="err">{e}</div>}
 <div className="grid2">{(D.fuels() as Fuel[]).map(fu=><div className="card" key={fu}><h3>{fu}</h3><div className="calc"><b>{inr(db.rates[fu])}</b> / litre</div>
 {D.can(u,'rate.change')?<><label>New rate (₹/L)</label><input type="number" step="0.01" value={v[fu]||''} onChange={x=>setV({...v,[fu]:x.target.value})}/><br/><br/><button className="btn" onClick={()=>upd(fu)}>Update Rate</button></>:<p>Only the owner can change rates.</p>}</div>)}</div>
 <div className="card"><h3>Rate history</h3><div className="scroll"><table><thead><tr><th>Fuel</th><th>Previous</th><th>New</th><th>By</th><th>Updated</th><th>Effective</th></tr></thead><tbody>{db.rateHistory.map((r,i)=><tr key={i}><td>{r.fuel}</td><td>{inr(r.prev)}</td><td>{inr(r.next)}</td><td>{r.by}</td><td>{dt(r.ts)}</td><td>{dt(r.effective)}</td></tr>)}</tbody></table></div></div></>}
export function Stock({u}:{u:User}){
 const [,f]=useState(0),db=D.get(),[fm,setFm]=useState({supplier:'',ref:'',fuel:'Diesel' as Fuel,qty:'',price:'',invoice:'',notes:''}),[dip,setDip]=useState<Record<string,string>>({}),[e,setE]=useState('');
 const can=D.can(u,'stock.delivery');
 return <><h1>Fuel Stock</h1>{e&&<div className="err">{e}</div>}<div className="grid2">{(D.fuels() as Fuel[]).map(fu=>{const s=D.stock(fu);return <div className="card" key={fu}><h3>{fu}</h3>
 <p>Opening {L(s.opening)} + Received {L(s.received)} − Sold {L(s.sold)}</p><div className="calc">Expected: <b>{L(s.expected)}</b></div>{s.expected<D.settings().lowStock&&<div className="err">Low stock alert</div>}
 {can&&<><label>Measured tank litres</label><input type="number" value={dip[fu]||''} onChange={x=>setDip({...dip,[fu]:x.target.value})}/><br/><br/><button className="btn" onClick={async()=>{try{await D.addDip(u,fu,+dip[fu]);setDip({});setE('');f(x=>x+1)}catch(x:any){setE(x.message)}}}>Save reconciliation</button></>}</div>})}</div>
 {can&&<div className="card"><h3>Record fuel delivery</h3><div className="grid">{(['supplier','ref','qty','price','invoice','notes'] as const).map(k=><div key={k}><label>{k}</label><input value={(fm as any)[k]} onChange={x=>setFm({...fm,[k]:x.target.value})}/></div>)}<div><label>fuel</label><select value={fm.fuel} onChange={x=>setFm({...fm,fuel:x.target.value as Fuel})}>{D.fuels().map(x=><option key={x}>{x}</option>)}</select></div></div><br/>
 <button className="btn" onClick={async()=>{try{await D.addDelivery(u,{...fm,qty:+fm.qty,price:+fm.price});setFm({...fm,supplier:'',ref:'',qty:'',price:'',invoice:'',notes:''});setE('');f(x=>x+1)}catch(x:any){setE(x.message)}}}>Add delivery</button></div>}
 <div className="card scroll"><h3>Deliveries</h3><table><thead><tr><th>Ref</th><th>Time</th><th>Supplier</th><th>Fuel</th><th>Qty</th><th>Price</th></tr></thead><tbody>{db.deliveries.map(d=><tr key={d.id}><td>{d.id}</td><td>{dt(d.ts)}</td><td>{d.supplier}</td><td>{d.fuel}</td><td>{L(d.qty)}</td><td>{inr(d.price)}</td></tr>)}</tbody></table></div>
 <div className="card scroll"><h3>Reconciliation history</h3><table><thead><tr><th>Time</th><th>Fuel</th><th>Expected</th><th>Measured</th><th>Difference</th></tr></thead><tbody>{db.dips.map((d,i)=><tr key={i}><td>{dt(d.ts)}</td><td>{d.fuel}</td><td>{L(d.expected)}</td><td>{L(d.actual)}</td><td>{L(d.actual-d.expected)}</td></tr>)}</tbody></table></div></>}
export function Employees({u}:{u:User}){
 const [,f]=useState(0),db=D.get(),[n,setN]=useState<any>({id:'',name:'',shift:'Morning',phone:'',role:'EMPLOYEE'}),[e,setE]=useState(''),[shown,setShown]=useState<{id:string;code:string;kind:string}|null>(null),[batch,setBatch]=useState<any>(null);
 const run=async(fn:()=>any)=>{try{await fn();setE('');f(x=>x+1)}catch(x:any){setE(x.message)}};
 return <><h1>Employees</h1>{e&&<div className="err">{e}</div>}
 {D.can(u,'accounts.manage_staff')&&<div className="card"><h3>Staff accounts</h3><p style={{fontSize:13}}>Add staff, reset passwords, change User IDs, disable or delete accounts in <Link to="/accounts"><b>Account Management</b></Link>.</p></div>}{shown&&<div className="card"><h3>One-time {shown.kind} code for {shown.id}</h3><p style={{fontSize:13}}>Give this code to the person privately. It is shown only now, works once, and expires in 7 days.</p><h2 style={{letterSpacing:2,userSelect:'all'}}>{shown.code}</h2><button className="btn alt" onClick={()=>setShown(null)}>Hide</button></div>}{!db.users.some(x=>x.role!=='OWNER'&&!x.removed)&&<div className="card">No records available. Use Account Management to create the first staff account.</div>}
 <div className="card scroll"><table><thead><tr><th>ID</th><th>Name</th><th>Role</th><th>Shift</th><th>Phone</th><th>Sales</th><th>Status</th><th></th></tr></thead><tbody>{db.users.filter(x=>!x.removed).map(x=><tr key={x.id}><td><Link to={'/employee/'+x.id}>{x.id}</Link></td><td>{x.name}</td><td>{x.role}</td><td>{x.shift}</td><td>{x.phone}</td><td>{inr(sum(db.txs.filter(t=>t.empId===x.id),t=>t.amount))}</td><td><span className={'pill '+(x.active?'g':'r')}>{x.active?'Active':'Inactive'}</span></td><td>{D.can(u,'accounts.manage_staff')&&x.id!==u.id&&<><button className="btn alt" onClick={()=>run(()=>D.toggleUser(u,x.id))}>{x.active?'Deactivate':'Reactivate'}</button></>}</td></tr>)}</tbody></table></div>
 <div className="card"><h3>Data retention</h3><p style={{fontSize:13}}>Business records are stored centrally and are append-only; they cannot be erased from the app. Backups and point-in-time recovery are managed in Supabase.</p></div></>}

const Empty=()=><p style={{color:'var(--mut)'}}>No records available.</p>;
