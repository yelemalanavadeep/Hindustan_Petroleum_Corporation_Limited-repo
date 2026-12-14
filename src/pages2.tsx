import {useState} from 'react';import {ChevronUp,ChevronDown} from 'lucide-react';
import {Ch} from './lazyChart';
// receipt photos from a phone camera are several MB: shrink them in the browser (canvas -> JPEG) so they fit the 300 KB limit and upload fast on mobile data
const readUrl=(fl:File)=>new Promise<string>((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result));r.onerror=()=>no(new Error('Could not read the file.'));r.readAsDataURL(fl)});
async function shrinkReceipt(fl:File):Promise<{data:string;name:string}|null>{
 const src=await readUrl(fl);if(!fl.type.startsWith('image/')||fl.size<=150000)return{data:src,name:fl.name};
 const img=await new Promise<HTMLImageElement>((ok,no)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=()=>no(new Error('Could not read the image.'));i.src=src});
 for(const [max,q] of [[1280,.72],[1024,.6],[800,.5]]){const k=Math.min(1,max/Math.max(img.width,img.height)),c=document.createElement('canvas');c.width=Math.max(1,Math.round(img.width*k));c.height=Math.max(1,Math.round(img.height*k));
  const x=c.getContext('2d')!;x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(img,0,0,c.width,c.height);const d=c.toDataURL('image/jpeg',q);if(d.length*0.75<=300000)return{data:d,name:fl.name.replace(/\.[^.]+$/,'')+'.jpg'}}
 return null}
import * as D from './db';import {User,VEHICLES,PAYMENTS,NOZZLES,EXP_CATS} from './db';
const inr=(n:number)=>'₹'+(+n).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const dt=(s:string)=>new Date(s).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'});
const sum=(a:any[],f:(x:any)=>number)=>a.reduce((s,x)=>s+f(x),0);
const dk=(t:D.Tx)=>D.dayKey(new Date(t.ts));
const Msg=({e,m}:{e?:string;m?:string})=><>{e&&<div className="err">{e}</div>}{m&&<div className="ok">{m}</div>}</>;
const Field=({l,children}:any)=><div><label>{l}</label>{children}</div>;
function DT({cols,rows,name}:{cols:string[];rows:any[][];name:string}){
 const [q,setQ]=useState(''),[s,setS]=useState(-1),[asc,setAsc]=useState(true),[p,setP]=useState(0),pr=false;
 let r=rows.filter(x=>!q||x.join(' ').toLowerCase().includes(q.toLowerCase()));
 if(s>=0)r=[...r].sort((a,b)=>{const x=a[s],y=b[s],c=typeof x==='number'&&typeof y==='number'?x-y:String(x).localeCompare(String(y));return asc?c:-c});
 const pages=Math.max(1,Math.ceil(r.length/(D.settings().pageSize||25))),pg=Math.min(p,pages-1),shown=pr?r:r.slice(pg*(D.settings().pageSize||25),(pg+1)*(D.settings().pageSize||25));
 const xl=async()=>{const XLSX=await import('xlsx');const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([cols,...r]),'Report');XLSX.writeFile(wb,name+'.xlsx')};
 const pdf=async()=>{const [{default:jsPDF},{default:autoTable}]=await Promise.all([import('jspdf'),import('jspdf-autotable')]);const d=new jsPDF({orientation:'landscape'});d.setFontSize(12);d.text(D.settings().name+' - '+name,14,12);autoTable(d,{head:[cols],body:r.map(x=>x.map(c=>String(c))),startY:18,styles:{fontSize:7}});d.save(name+'.pdf')};
 return <div className="card"><div className="row noprint"><input placeholder="Search" value={q} onChange={e=>{setQ(e.target.value);setP(0)}}/><button className="btn alt" onClick={xl}>Download Excel (.xlsx)</button><button className="btn" onClick={pdf}>Download PDF</button></div>
 <p style={{fontSize:12}}>{name} · {r.length} records · generated {new Date().toLocaleString('en-IN')}</p>
 <div className="scroll"><table><thead><tr>{cols.map((c,i)=><th key={c} style={{cursor:'pointer'}} onClick={()=>{setAsc(s===i?!asc:true);setS(i)}}>{c}{s===i&&(asc?<ChevronUp size={13} style={{verticalAlign:'-2px',marginLeft:4}}/>:<ChevronDown size={13} style={{verticalAlign:'-2px',marginLeft:4}}/>)}</th>)}</tr></thead>
 <tbody>{shown.map((x,i)=><tr key={i}>{x.map((c,j)=><td key={j}>{c}</td>)}</tr>)}{!r.length&&<tr><td colSpan={cols.length}>No records found.</td></tr>}</tbody></table></div>
 {!pr&&<div className="row noprint" style={{marginTop:10}}><button className="btn alt" disabled={pg===0} onClick={()=>setP(pg-1)}>Prev</button><span style={{flex:'none'}}>Page {pg+1} / {pages}</span><button className="btn alt" disabled={pg>=pages-1} onClick={()=>setP(pg+1)}>Next</button></div>}</div>}
const useF=()=>{const[,f]=useState(0);return()=>f(x=>x+1)};
export function Vehicles({u}:{u:User}){
 const all=D.listTxs(u),emps=[...new Set(all.map(t=>t.empId))].sort(),[from,setFrom]=useState(''),[to,setTo]=useState(''),[v,setV]=useState(''),[fu,setFu]=useState(''),[em,setEm]=useState('');
 const sel=all.filter(t=>(!from||dk(t)>=from)&&(!to||dk(t)<=to)&&(!v||t.vehicle===v)&&(!fu||t.fuel===fu)&&(!em||t.empId===em));
 const rows=VEHICLES.map(x=>{const a=sel.filter(t=>t.vehicle===x);return[x,a.length,+sum(a,t=>t.litres).toFixed(2),+sum(a.filter(t=>t.fuel==='Petrol'),t=>t.litres).toFixed(2),+sum(a.filter(t=>t.fuel==='Diesel'),t=>t.litres).toFixed(2),+sum(a,t=>t.amount).toFixed(2)]});
 const now=Date.now(),per=(d:number)=>all.filter(t=>now-new Date(t.ts).getTime()<d*864e5).length;
 return <><h1>Vehicle Analytics</h1><div className="card grid"><input type="date" value={from} onChange={e=>setFrom(e.target.value)}/><input type="date" value={to} onChange={e=>setTo(e.target.value)}/>
 <select value={v} onChange={e=>setV(e.target.value)}><option value="">All vehicles</option>{VEHICLES.map(x=><option key={x}>{x}</option>)}</select><select value={fu} onChange={e=>setFu(e.target.value)}><option value="">All fuels</option>{D.fuels().map(x=><option key={x}>{x}</option>)}</select><select value={em} onChange={e=>setEm(e.target.value)}><option value="">All employees</option>{emps.map(x=><option key={x}>{x}</option>)}</select></div>
 <div className="grid"><div className="card kpi"><span>Vehicles (24h)</span><b>{per(1)}</b></div><div className="card kpi"><span>Vehicles (7 days)</span><b>{per(7)}</b></div><div className="card kpi"><span>Vehicles (30 days)</span><b>{per(30)}</b></div><div className="card kpi"><span>Filtered vehicles</span><b>{sel.length}</b></div></div>
 <div className="card">{!sel.length?<p>No records available.</p>:<Ch kind="bar" data={rows.map(r=>({name:r[0],Vehicles:r[1]}))} dataKey="Vehicles" interval={0} fontSize={10} decimals={false}/>}</div>
 <DT name="vehicle-analytics" cols={['Vehicle','Count','Litres','Petrol L','Diesel L','Revenue ₹']} rows={rows}/></>}
export function Nozzles({u}:{u:User}){
 const r=useF(),x=D.ext(),db=D.get(),[f,setF]=useState({nozzle:'P01',date:D.dayKey(new Date()),shift:'Morning',open:'',close:'',emp:''}),[e,setE]=useState('');
 const rows=x.nozzleReadings.map((n:any)=>{const rec=+sum(db.txs.filter(t=>t.nozzle===n.nozzle&&dk(t)===n.date),t=>t.litres).toFixed(3),d=+(n.litres-rec).toFixed(3);return[n.date,n.nozzle,NOZZLES.find(z=>z.id===n.nozzle)?.disp,n.shift,n.emp,n.open,n.close,n.litres,rec,d,Math.abs(d)>0.5?'MISMATCH':'OK']});
 return <><h1>Dispensers & Nozzles</h1><p style={{color:'var(--mut)'}}>Totalizer readings are entered manually in this demo. No dispenser is connected.</p><Msg e={e}/>
 <div className="card"><div className="grid"><Field l="Nozzle"><select value={f.nozzle} onChange={e=>setF({...f,nozzle:e.target.value})}>{NOZZLES.map(n=><option key={n.id} value={n.id}>{n.id} · {n.disp} · {n.fuel}</option>)}</select></Field><Field l="Date"><input type="date" value={f.date} onChange={e=>setF({...f,date:e.target.value})}/></Field><Field l="Shift"><select value={f.shift} onChange={e=>setF({...f,shift:e.target.value})}><option>Morning</option><option>Afternoon</option><option>Night</option></select></Field><Field l="Employee"><select value={f.emp} onChange={e=>setF({...f,emp:e.target.value})}><option value="">Select employee</option>{db.users.filter(z=>z.role==='EMPLOYEE').map(z=><option key={z.id}>{z.id}</option>)}</select></Field><Field l="Opening"><input type="number" value={f.open} onChange={e=>setF({...f,open:e.target.value})}/></Field><Field l="Closing"><input type="number" value={f.close} onChange={e=>setF({...f,close:e.target.value})}/></Field></div><br/>
 <button className="btn" onClick={async()=>{try{await D.addReading(u,{...f,open:+f.open,close:+f.close});setE('');r()}catch(z:any){setE(z.message)}}}>Save reading</button></div>
 <DT name="nozzle-readings" cols={['Date','Nozzle','Dispenser','Shift','Employee','Opening','Closing','Dispensed L','Recorded txn L','Difference','Status']} rows={rows}/></>}
export function Recon({u}:{u:User}){
 const r=useF(),x=D.ext(),today=D.dayKey(new Date()),[a,setA]=useState({Cash:'',UPI:'',Card:'',notes:''}),[e,setE]=useState(''),[nt,setNt]=useState<Record<string,string>>({});
 const ex=u.role==='EMPLOYEE'?D.expectedFor(u.id,today):null,list=x.recon.filter((z:any)=>u.role!=='EMPLOYEE'||z.empId===u.id);
 const rev=async(id:string,s:string)=>{try{await D.reviewRecon(u,id,s,nt[id]||'');setE('');r()}catch(z:any){setE(z.message)}};
 return <><h1>Shift Closing & Reconciliation</h1><p style={{color:'var(--mut)'}}>Settlement figures are entered manually; nothing is verified against any bank, UPI or card system.</p><Msg e={e}/>
 {ex&&<div className="card" style={{maxWidth:520}}><h3>Close my shift ({today})</h3><p>Expected: Cash {inr(ex.Cash)} · UPI {inr(ex.UPI)} · Card {inr(ex.Card)} · Authorized credit {inr(ex.Credit)}</p>
 {(['Cash','UPI','Card'] as const).map(k=><Field key={k} l={'Actual '+k+' (₹)'}><input type="number" value={a[k]} onChange={z=>setA({...a,[k]:z.target.value})}/></Field>)}<Field l="Notes"><textarea value={a.notes} onChange={z=>setA({...a,notes:z.target.value})}/></Field><br/>
 <button className="btn" onClick={async()=>{try{await D.submitShift(u,{Cash:+a.Cash,UPI:+a.UPI,Card:+a.Card},a.notes);setE('');setA({Cash:'',UPI:'',Card:'',notes:''});r()}catch(z:any){setE(z.message)}}}>Submit shift closing</button></div>}
 <div className="card scroll"><table><thead><tr><th>ID</th><th>Date</th><th>Employee</th><th>Expected (C/U/Cd)</th><th>Actual (C/U/Cd)</th><th>Difference</th><th>Status</th><th>Review</th></tr></thead><tbody>{list.map((z:any)=><tr key={z.id}><td>{z.id}</td><td>{z.date}</td><td>{z.empId}</td><td>{z.expected.Cash}/{z.expected.UPI}/{z.expected.Card}</td><td>{z.actual.Cash}/{z.actual.UPI}/{z.actual.Card}</td><td><span className={'pill '+(z.diff?'r':'g')}>{inr(z.diff)}</span></td><td>{z.status}{z.reviewNote?' – '+z.reviewNote:''}</td>
 <td>{z.status==='Pending'&&(u.role==='OWNER'||u.role==='MANAGER')&&<div className="row"><input placeholder="Note" value={nt[z.id]||''} onChange={q=>setNt({...nt,[z.id]:q.target.value})}/><button className="btn" onClick={()=>rev(z.id,'Approved')}>Approve</button><button className="btn red" onClick={()=>rev(z.id,'Rejected')}>Reject</button></div>}</td></tr>)}{!list.length&&<tr><td colSpan={8}>No shift closings yet.</td></tr>}</tbody></table></div></>}
export function Expenses({u}:{u:User}){
 const r=useF(),x=D.ext(),blank={id:'',title:'',category:EXP_CATS[0],amount:'',date:D.dayKey(new Date()),pay:'Cash',description:''},[f,setF]=useState<any>(blank),[e,setE]=useState(''),[cat,setCat]=useState(''),[from,setFrom]=useState(''),[to,setTo]=useState('');
 const list=x.expenses.filter((z:any)=>(!cat||z.category===cat)&&(!from||z.date>=from)&&(!to||z.date<=to)),m:Record<string,number>={};list.forEach((z:any)=>m[z.date.slice(0,7)]=(m[z.date.slice(0,7)]||0)+z.amount);
 const can=D.can(u,'expense.edit');
 return <><h1>Expenses</h1><Msg e={e}/><div className="card"><h3>{f.id?'Edit '+f.id:'Add expense'}</h3><div className="grid"><Field l="Title"><input value={f.title} onChange={z=>setF({...f,title:z.target.value})}/></Field><Field l="Category"><select value={f.category} onChange={z=>setF({...f,category:z.target.value})}>{EXP_CATS.map(c=><option key={c}>{c}</option>)}</select></Field><Field l="Amount ₹"><input type="number" value={f.amount} onChange={z=>setF({...f,amount:z.target.value})}/></Field><Field l="Date"><input type="date" value={f.date} onChange={z=>setF({...f,date:z.target.value})}/></Field><Field l="Payment"><select value={f.pay} onChange={z=>setF({...f,pay:z.target.value})}>{PAYMENTS.map(c=><option key={c}>{c}</option>)}</select></Field><Field l="Description"><input value={f.description} onChange={z=>setF({...f,description:z.target.value})}/></Field><Field l="Receipt (image/PDF, max 300 KB)"><input type="file" accept="image/*,application/pdf" onChange={async z=>{const fl=z.target.files?.[0];if(!fl)return;try{if(!fl.type.startsWith('image/')&&fl.size>300000){setE('Receipt must be 300 KB or smaller.');return}const r=await shrinkReceipt(fl);if(!r){setE('That image is too large to shrink under 300 KB. Try a smaller photo.');return}setE('');setF((p:any)=>({...p,receipt:r.data,receiptName:r.name}))}catch(x:any){setE(x.message)}}}/>{f.receiptName&&<small>{f.receiptName}</small>}</Field></div><br/>
 <div className="row"><button className="btn" onClick={async()=>{try{await D.saveExpense(u,{...f,amount:+f.amount});setF(blank);setE('');r()}catch(z:any){setE(z.message)}}}>{f.id?'Save changes':'Add expense'}</button>{can&&<select value={f.id} onChange={z=>{const s=x.expenses.find((q:any)=>q.id===z.target.value);setF(s?{...s}:blank)}}><option value="">Edit existing…</option>{x.expenses.map((z:any)=><option key={z.id} value={z.id}>{z.id} {z.title}</option>)}</select>}</div></div>
 <div className="card row"><select value={cat} onChange={z=>setCat(z.target.value)}><option value="">All categories</option>{EXP_CATS.map(c=><option key={c}>{c}</option>)}</select><input type="date" value={from} onChange={z=>setFrom(z.target.value)}/><input type="date" value={to} onChange={z=>setTo(z.target.value)}/></div>
 <div className="card"><h3>Monthly expenses</h3>{!Object.keys(m).length?<p>No records available.</p>:<Ch kind="bar" height={200} data={Object.entries(m).sort().map(([name,Total])=>({name,Total}))} dataKey="Total" fill="#003B70"/>}</div>
 <DT name="expenses" cols={['Date','ID','Title','Category','Amount','Payment','By','Description','Receipt']} rows={list.map((z:any)=>[z.date,z.id,z.title,z.category,z.amount,z.pay,z.by,z.description,z.receiptName||'-'])}/>{list.filter((z:any)=>z.receiptName).length>0&&<div className="card"><h3>Receipts</h3>{list.filter((z:any)=>z.receiptName).map((z:any)=><div key={z.id}><a href="#" onClick={async ev=>{ev.preventDefault();try{const d=await D.fetchReceipt(z.id);const a=document.createElement('a');a.href=d;a.download=z.receiptName;a.click()}catch(x:any){setE(x.message)}}}>{z.id}: {z.receiptName}</a></div>)}</div>}</>}
export function Corrections({u}:{u:User}){
 const r=useF(),x=D.ext(),mine=D.listTxs(u).slice(-30).reverse(),[f,setF]=useState({tx:'',reason:'',req:''}),[e,setE]=useState(''),[nt,setNt]=useState<Record<string,string>>({});
 const list=x.corrections.filter((z:any)=>u.role!=='EMPLOYEE'||z.empId===u.id);
 const rev=async(id:string,s:string)=>{try{await D.reviewCorrection(u,id,s,nt[id]||'');setE('');r()}catch(z:any){setE(z.message)}};
 return <><h1>Correction Requests</h1><p style={{color:'var(--mut)'}}>Completed transactions are never edited or deleted. Approved corrections are recorded alongside the original.</p><Msg e={e}/>
 {u.role==='EMPLOYEE'&&<div className="card" style={{maxWidth:520}}><Field l="Transaction"><select value={f.tx} onChange={z=>setF({...f,tx:z.target.value})}><option value="">Select…</option>{mine.map(t=><option key={t.id} value={t.id}>{t.id} · {t.fuel} · {inr(t.amount)}</option>)}</select></Field><Field l="Reason"><textarea value={f.reason} onChange={z=>setF({...f,reason:z.target.value})}/></Field><Field l="Requested correction"><textarea value={f.req} onChange={z=>setF({...f,req:z.target.value})}/></Field><br/>
 <button className="btn" onClick={async()=>{try{await D.requestCorrection(u,f.tx,f.reason,f.req);setF({tx:'',reason:'',req:''});setE('');r()}catch(z:any){setE(z.message)}}}>Submit request</button></div>}
 <div className="card scroll"><table><thead><tr><th>ID</th><th>Transaction</th><th>Employee</th><th>Reason</th><th>Requested</th><th>Status</th><th>Review</th></tr></thead><tbody>{list.map((z:any)=><tr key={z.id}><td>{z.id}</td><td>{z.txId}</td><td>{z.empId}</td><td>{z.reason}</td><td>{z.requested}</td><td>{z.status}{z.note?' – '+z.note:''}</td><td>{z.status==='Pending'&&u.role!=='EMPLOYEE'&&<div className="row"><input placeholder="Note" value={nt[z.id]||''} onChange={q=>setNt({...nt,[z.id]:q.target.value})}/><button className="btn" onClick={()=>rev(z.id,'Approved')}>Approve</button><button className="btn red" onClick={()=>rev(z.id,'Rejected')}>Reject</button></div>}</td></tr>)}{!list.length&&<tr><td colSpan={7}>No correction requests.</td></tr>}</tbody></table></div></>}
const wk=(d:string)=>{const x=new Date(d);x.setDate(x.getDate()-((x.getDay()+6)%7));return D.dayKey(x)};
const TXC=['Date','ID','Employee','Vehicle','Fuel','Rate','Litres','Amount','Payment'];
export function Reports({u}:{u:User}){
 const db=D.get(),x=D.ext(),[k,setK]=useState('daily'),[from,setFrom]=useState(''),[to,setTo]=useState('');
 const ft=db.txs.filter(t=>(!from||dk(t)>=from)&&(!to||dk(t)<=to));
 const g=(a:D.Tx[],key:(t:D.Tx)=>string)=>{const m:Record<string,number[]>={};a.forEach(t=>{const o=m[key(t)]||(m[key(t)]=[0,0,0]);o[0]++;o[1]+=t.litres;o[2]+=t.amount});return Object.entries(m).sort().map(([n,o])=>[n,o[0],+o[1].toFixed(2),+o[2].toFixed(2)])};
 const GC=(n:string)=>[n,'Transactions','Litres','Revenue ₹'];
 const tr=(a:D.Tx[])=>a.map(t=>[dk(t),t.id,t.empId,t.vehicle,t.fuel,t.rate,+t.litres.toFixed(3),t.amount,t.pay]);
 const inR=(d:string)=>(!from||d>=from)&&(!to||d<=to);
 const R:Record<string,[string,string[],any[][]]>={
  daily:['Daily Sales Report',GC('Date'),g(ft,dk)],weekly:['Weekly Sales Report',GC('Week starting'),g(ft,t=>wk(dk(t)))],monthly:['Monthly Sales Report',GC('Month'),g(ft,t=>dk(t).slice(0,7))],
  employee:['Employee-wise Sales',GC('Employee'),g(ft,t=>t.empId)],
  attendance:['Employee Attendance',['Date','Employee','In','Out'],db.att.filter(a=>inR(a.date)).map(a=>[a.date,a.empId,a.in,a.out||'-'])],
  vehicle:['Vehicle-wise Sales',GC('Vehicle'),g(ft,t=>t.vehicle)],petrol:['Petrol Sales',TXC,tr(ft.filter(t=>t.fuel==='Petrol'))],diesel:['Diesel Sales',TXC,tr(ft.filter(t=>t.fuel==='Diesel'))],
  other:['Other Fuels Sales',TXC,tr(ft.filter(t=>!['Petrol','Diesel'].includes(t.fuel)))],cash:['Cash Collection',TXC,tr(ft.filter(t=>t.pay==='Cash'))],upi:['UPI Collection (recorded, not bank-verified)',TXC,tr(ft.filter(t=>t.pay==='UPI'))],card:['Card Payments (recorded)',TXC,tr(ft.filter(t=>t.pay==='Card'))],
  stock:['Fuel Stock',['Fuel','Opening','Received','Sold','Expected closing'],(D.fuels() as string[]).map(f=>{const s=D.stock(f);return[f,s.opening,s.received,+s.sold.toFixed(2),+s.expected.toFixed(2)]})],
  delivery:['Fuel Deliveries',['Date','Ref','Supplier','Fuel','Qty L','Price','Invoice'],db.deliveries.map(d=>[D.dayKey(new Date(d.ts)),d.id,d.supplier,d.fuel,d.qty,d.price,d.invoice]).filter(r=>inR(r[0] as string))],
  nozzle:['Nozzle Readings',['Date','Nozzle','Shift','Employee','Opening','Closing','Litres'],x.nozzleReadings.filter((n:any)=>inR(n.date)).map((n:any)=>[n.date,n.nozzle,n.shift,n.emp,n.open,n.close,n.litres])],
  shift:['Shift Closing',['Date','ID','Employee','Difference ₹','Status'],x.recon.filter((n:any)=>inR(n.date)).map((n:any)=>[n.date,n.id,n.empId,n.diff,n.status])],
  expense:['Expense Report',['Date','ID','Title','Category','Amount'],x.expenses.filter((n:any)=>inR(n.date)).map((n:any)=>[n.date,n.id,n.title,n.category,n.amount])],
  recon:['Reconciliation (tank dips)',['Date','Fuel','Expected L','Measured L','Difference L'],db.dips.map(d=>[D.dayKey(new Date(d.ts)),d.fuel,+d.expected.toFixed(2),d.actual,+(d.actual-d.expected).toFixed(2)]).filter(r=>inR(r[0] as string))],
  correction:['Correction Requests',['Date','ID','Transaction','Employee','Status'],x.corrections.map((n:any)=>[D.dayKey(new Date(n.ts)),n.id,n.txId,n.empId,n.status]).filter((r:any)=>inR(r[0]))]};
 const [title,cols,rows]=R[k];
 return <><h1>Reports Centre</h1><div className="card row noprint"><select value={k} onChange={e=>setK(e.target.value)}>{Object.entries(R).map(([id,v])=><option key={id} value={id}>{v[0]}</option>)}</select><input type="date" value={from} onChange={e=>setFrom(e.target.value)}/><input type="date" value={to} onChange={e=>setTo(e.target.value)}/></div>
 <h3>{D.settings().name} – {title}</h3><DT key={k+from+to} name={title.replace(/\W+/g,'-').toLowerCase()} cols={cols} rows={rows}/></>}
export function Notifications({u}:{u:User}){
 const db=D.get(),[m,setM]=useState(''),alerts:string[]=[];
 (D.fuels() as string[]).forEach(f=>{if(D.settings().notify.stock&&D.stock(f).expected<D.settings().lowStock)alerts.push('Low '+f+' stock: '+D.stock(f).expected.toFixed(0)+' L expected')});
 if(u.role!=='EMPLOYEE'){if(D.settings().notify.mismatch)D.ext().recon.filter((r:any)=>r.status==='Pending'&&r.diff!==0).forEach((r:any)=>alerts.push('Payment mismatch pending review: '+r.id+' ('+r.diff+')'));if(D.settings().notify.corrections)D.ext().corrections.filter((c:any)=>c.status==='Pending').forEach((c:any)=>alerts.push('Correction request pending: '+c.id))}
 const mods=[...new Set(db.audit.map(a=>a.module))],rows=db.audit.filter(a=>(u.role!=='EMPLOYEE'||a.user===u.id)&&(!m||a.module===m)).map(a=>[dt(a.ts),a.user,a.module,a.action,a.prev||'',a.next||'']);
 return <><h1>Notifications & Audit Log</h1>{alerts.map((a,i)=><div key={i} className="err">{a}</div>)}{!alerts.length&&<div className="ok">No active alerts.</div>}
 <div className="card"><select value={m} onChange={e=>setM(e.target.value)}><option value="">All modules</option>{mods.map(x=><option key={x}>{x}</option>)}</select><p style={{fontSize:12}}>Read-only audit trail.</p></div><DT key={m} name="audit-log" cols={['Time','User','Module','Action','Previous','New']} rows={rows}/></>}
export function SettingsPage({u}:{u:User}){
 const [f,setF]=useState<any>({...D.settings()}),[e,setE]=useState(''),[ok,setOk]=useState('');
 return <><h1>Settings</h1><Msg e={e} m={ok}/><div className="card" style={{maxWidth:520}}>{[['name','Business name'],['owner','Owner name'],['phone','Contact'],['address','Address'],['lowStock','Low-stock alert level (L)']].map(([k,l])=><Field key={k} l={l}><input value={f[k]} onChange={z=>setF({...f,[k]:z.target.value})}/></Field>)}<br/>
 <button className="btn" onClick={async()=>{try{await D.saveSettings(u,f);setE('');setOk('Settings saved.')}catch(z:any){setOk('');setE(z.message)}}}>Save settings</button></div>
 <Prefs u={u}/><Lists u={u}/><div className="card"><h3>Reference data</h3><p>Vehicles: {VEHICLES.join(', ')}</p><p>Payments: {PAYMENTS.join(', ')}</p><p>Nozzles: {NOZZLES.map(n=>n.id+'@'+n.disp).join(', ')}</p><p>Shifts: Morning, Afternoon, Night. Fuel rates are managed on the Fuel Rates page. Demo reset is on the Employees page.</p></div></>}

function Lists({u}:{u:User}){
 const [v,setV]=useState(VEHICLES.join(', ')),[p,setP]=useState(PAYMENTS.join(', ')),[nf,setNf]=useState({name:'',rate:'',nozzle:'',disp:''}),[e,setE]=useState(''),[m,setM]=useState('');
 const run=async(fn:()=>any,ok:string)=>{try{await fn();setE('');setM(ok)}catch(z:any){setM('');setE(z.message)}};
 return <div className="card" style={{maxWidth:620}}><h3>Vehicle categories and payment methods (comma separated)</h3><Msg e={e} m={m}/><Field l="Vehicle categories"><textarea value={v} onChange={z=>setV(z.target.value)}/></Field><Field l="Payment methods"><textarea value={p} onChange={z=>setP(z.target.value)}/></Field><br/>
 <button className="btn" onClick={()=>run(()=>D.saveLists(u,v.split(','),p.split(',')),'Lists saved.')}>Save lists</button>
 <h3 style={{marginTop:20}}>Add another fuel type</h3><div className="grid"><input placeholder="Fuel name" value={nf.name} onChange={z=>setNf({...nf,name:z.target.value})}/><input type="number" placeholder="Rate ₹/L" value={nf.rate} onChange={z=>setNf({...nf,rate:z.target.value})}/><input placeholder="Nozzle ID" value={nf.nozzle} onChange={z=>setNf({...nf,nozzle:z.target.value})}/><input placeholder="Dispenser ID" value={nf.disp} onChange={z=>setNf({...nf,disp:z.target.value})}/></div><br/>
 <button className="btn alt" onClick={()=>run(async()=>{await D.addFuel(u,nf.name,+nf.rate,nf.nozzle,nf.disp);setNf({name:'',rate:'',nozzle:'',disp:''})},'Fuel added.')}>Add fuel</button></div>}

function Prefs({u}:{u:User}){
 const s=D.settings(),[n,setN]=useState<any>({...s.notify}),[ps,setPs]=useState(String(s.pageSize)),[st,setSt]=useState<any>({...s.shiftTimes}),[nz,setNz]=useState({id:'',disp:'',fuel:D.fuels()[0]}),[e,setE]=useState(''),[m,setM]=useState('');
 const run=async(fn:()=>any,ok:string)=>{try{await fn();setE('');setM(ok)}catch(z:any){setM('');setE(z.message)}};
 return <><div className="card" style={{maxWidth:620}}><h3>Notification, report and shift preferences</h3><Msg e={e} m={m}/>
 {[['stock','Low stock alerts'],['mismatch','Payment mismatch alerts'],['corrections','Pending correction alerts']].map(([k,l])=><label key={k} style={{display:'flex',gap:8,fontSize:14}}><input type="checkbox" style={{width:'auto'}} checked={!!n[k]} onChange={z=>setN({...n,[k]:z.target.checked})}/>{l}</label>)}
 <Field l="Rows per report page"><input type="number" value={ps} onChange={z=>setPs(z.target.value)}/></Field>
 {Object.keys(st).map(k=><Field key={k} l={k+' shift hours'}><input value={st[k]} onChange={z=>setSt({...st,[k]:z.target.value})}/></Field>)}<br/>
 <button className="btn" onClick={()=>run(()=>D.savePrefs(u,n,+ps,st),'Preferences saved.')}>Save preferences</button>
 <h3 style={{marginTop:20}}>Add nozzle</h3><div className="grid"><input placeholder="Nozzle ID" value={nz.id} onChange={z=>setNz({...nz,id:z.target.value})}/><input placeholder="Dispenser ID" value={nz.disp} onChange={z=>setNz({...nz,disp:z.target.value})}/><select value={nz.fuel} onChange={z=>setNz({...nz,fuel:z.target.value})}>{D.fuels().map(x=><option key={x}>{x}</option>)}</select></div><br/>
 <button className="btn alt" onClick={()=>run(async()=>{await D.addNozzle(u,nz.id,nz.disp,nz.fuel);setNz({...nz,id:'',disp:''})},'Nozzle added.')}>Add nozzle</button></div>
 <div className="card"><h3>Data retention</h3><p style={{fontSize:13}}>Business records are stored centrally and are append-only; they cannot be erased from the app. Backups are managed in Supabase.</p></div></>}
