// Daily employee-wise summaries. Every figure comes from the server (bp_daily_summary: live records, Asia/Kolkata days); this file only displays it.
import {useEffect,useRef,useState} from 'react';
import * as D from './db';import {User,DaySum,SummaryResult} from './db';import {supabase} from './api';
const inr=(n:number)=>'₹'+(+n||0).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const lit=(n:number)=>(+n||0).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:3})+' L';
const MON=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const dmy=(s:string)=>{const[y,m,d]=s.split('-').map(Number);return `${d} ${MON[m-1]} ${y}`};     // plain calendar date: no timezone conversion
const methods=(pay:string[],...maps:Record<string,number>[])=>[...pay,...[...new Set(maps.flatMap(m=>Object.keys(m||{})))].filter(k=>!pay.includes(k))];
const Line=({l,v,b}:{l:string;v:any;b?:boolean})=><><div style={{color:'var(--mut)'}}>{l}</div><div style={{textAlign:'right',fontWeight:b?700:500}}>{v}</div></>;

/** Shown to the employee right after a successful clock-out (and from "Today's summary"). */
export function DaySummaryDialog({data,onClose}:{data:{row:DaySum|null;payments:string[]}|null;onClose:()=>void}){
 if(!data)return null;const s=data.row;
 return <div role="dialog" aria-modal="true" style={{position:'fixed',inset:0,background:'#10212b8c',zIndex:50,display:'flex',alignItems:'flex-start',justifyContent:'center',overflowY:'auto',padding:12}}>
  <div className="card" style={{width:'min(520px,100%)',margin:'24px 0'}}>
   {!s?<><h3>Daily summary</h3><p>No summary is available yet.</p></>:<>
    <h3 style={{marginBottom:4}}>Your summary for {dmy(s.date)}</h3>
    <p style={{fontSize:12,color:'var(--mut)',margin:'0 0 10px'}}>Calculated from the saved records, including any corrections.</p>
    <div style={{display:'grid',gridTemplateColumns:'1fr auto',gap:'6px 12px',fontSize:14}}>
     <Line l="Employee" v={s.name}/><Line l="Employee ID" v={s.empId}/><Line l="Date" v={dmy(s.date)}/><Line l="Shift" v={s.shift||'-'}/>
     <Line l="Clock-in" v={s.clockIn||'-'}/><Line l="Clock-out" v={s.clockOut||'-'}/>
     <Line l="Total transactions" v={s.txns} b/><Line l="Vehicles served" v={s.vehicles} b/>
     <Line l="Petrol" v={lit(s.petrol)}/><Line l="Diesel" v={lit(s.diesel)}/><Line l="Total litres" v={lit(s.litres)} b/>
     <Line l="Total sales" v={inr(s.amount)} b/>
     {methods(data.payments,s.byPayment).map(m=><Line key={m} l={m} v={inr(s.byPayment?.[m]||0)}/>)}
    </div>
    {s.attDate&&s.attDate!==s.date&&<p style={{fontSize:12,color:'var(--mut)'}}>Night shift: sales made before midnight are counted in the summary of {dmy(s.attDate)}.</p>}
    {s.edited>0&&<p style={{fontSize:12,color:'var(--warn)'}}>{s.edited} transaction{s.edited>1?'s were':' was'} corrected; the totals above use the corrected values.</p>}</>}
   <button className="btn" style={{width:'100%',marginTop:12}} onClick={onClose}>Done</button>
  </div></div>}

function Records({row,onClose}:{row:DaySum;onClose:()=>void}){
 const [list,setList]=useState<any[]|null>(null),[err,setErr]=useState('');
 useEffect(()=>{let live=true;setList(null);setErr('');
  const uid=D.get().users.find(x=>x.id===row.empId)?.uid,next=new Date(Date.parse(row.date+'T00:00:00Z')+864e5).toISOString().slice(0,10);
  if(!uid){setErr('Employee not found.');return}
  // Read straight from the database under RLS (a person without tx.read_all would only ever get their own rows here too). IST day = [00:00+05:30, next 00:00+05:30)
  supabase.from('transactions').select('txn_no,created_at,fuel_code,litres,amount,payment_method,vehicle_type,registration,edit_count').eq('employee_id',uid).eq('status','COMPLETED')
   .gte('created_at',row.date+'T00:00:00+05:30').lt('created_at',next+'T00:00:00+05:30').order('txn_no').then(({data,error}:any)=>{if(!live)return;if(error)setErr('Could not load the records.');else setList(data||[])});
  return()=>{live=false}},[row.empId,row.date,row.txns,row.amount]);
 const n=list?.length||0,sum=(list||[]).reduce((s,t)=>s+Number(t.amount),0),ok=list&&n===row.txns&&Math.round(sum*100)===Math.round(row.amount*100);
 return <div className="card"><div className="row"><h3 style={{margin:0,flex:'1 1 auto'}}>{row.name} ({row.empId}) · {dmy(row.date)} · transactions</h3><button className="btn alt" onClick={onClose}>Close</button></div>
  {err&&<div className="err">{err}</div>}{!list&&!err&&<p>Loading…</p>}
  {list&&<><div className="scroll"><table><thead><tr><th>ID</th><th>Time (IST)</th><th>Fuel</th><th>Litres</th><th>Amount</th><th>Payment</th><th>Vehicle</th><th>Registration</th></tr></thead>
   <tbody>{list.map(t=><tr key={t.txn_no}><td>TXN-{String(t.txn_no).padStart(6,'0')}{t.edit_count>0&&<span style={{fontSize:10,color:'var(--warn)'}}> (edited)</span>}</td><td>{new Date(t.created_at).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hour12:true})}</td><td>{t.fuel_code}</td><td>{Number(t.litres).toFixed(3)}</td><td>{inr(Number(t.amount))}</td><td>{t.payment_method}</td><td>{t.vehicle_type||'-'}</td><td>{t.registration||'-'}</td></tr>)}{!n&&<tr><td colSpan={8}>No transactions.</td></tr>}</tbody></table></div>
   <p style={{fontSize:12,marginTop:8}}>{n} record{n===1?'':'s'} · {inr(sum)} {ok?'· matches the summary':'· differs from the summary above (data just changed — it will refresh)'}</p></>}</div>}

export function DailySummary({u}:{u:User}){
 const today=D.istToday(),db=D.get();
 const [from,setFrom]=useState(today),[to,setTo]=useState(today),[emp,setEmp]=useState(''),[hide,setHide]=useState(false),[res,setRes]=useState<SummaryResult|null>(null),[err,setErr]=useState(''),[busy,setBusy]=useState(false),[rec,setRec]=useState<{date:string;empId:string}|null>(null),seq=useRef(0);
 // reload whenever the filter changes or the live transaction/attendance data changes (so edits and new sales show up without a manual refresh)
 useEffect(()=>{if(to<from){setErr('The end date is before the start date.');return}
  const n=++seq.current;setBusy(true);
  const t=setTimeout(async()=>{try{const r=await D.daySummary(from,to,emp);if(n===seq.current){setRes(r);setErr('')}}catch(e:any){if(n===seq.current)setErr(e.message)}if(n===seq.current)setBusy(false)},250);
  return()=>clearTimeout(t)},[from,to,emp,db.txs,db.att]);
 const recRow=rec?res?.rows.find(r=>r.date===rec.date&&r.empId===rec.empId):null;   // follows the live data, so an edit while it is open updates it
 const pay=res?methods(res.payments,res.totals.byPayment,...res.rows.map(r=>r.byPayment)):[];
 const rows=(res?.rows||[]).filter(r=>!hide||r.txns>0||r.clockIn||r.clockStatus&&r.clockStatus!=='No clock-in');
 const multi=from!==to,head=['Date','Employee','ID','Shift','Clock-in','Clock-out','Attendance','Transactions','Vehicles','Petrol (L)','Diesel (L)','Total litres','Total sales (₹)',...pay];
 const body=rows.map(r=>[r.date,r.name,r.empId,r.shift||'',r.clockIn||'',r.clockOut||'',r.clockStatus||'',r.txns,r.vehicles,r.petrol,r.diesel,r.litres,r.amount,...pay.map(p=>r.byPayment?.[p]||0)]);
 const name=`daily-summary-${from}${multi?'_to_'+to:''}`;
 const xl=async()=>{const X=await import('xlsx');const wb=X.utils.book_new();X.utils.book_append_sheet(wb,X.utils.aoa_to_sheet([head,...body]),'Daily summary');X.writeFile(wb,name+'.xlsx')};
 const pdf=async()=>{const [{default:J},{default:A}]=await Promise.all([import('jspdf'),import('jspdf-autotable')]);const d=new J({orientation:'landscape'});d.setFontSize(12);d.text(D.settings().name+' - Daily employee summary '+from+(multi?' to '+to:''),14,12);A(d,{head:[head],body:body.map(r=>r.map(String)),startY:18,styles:{fontSize:6}});d.save(name+'.pdf')};
 const T=res?.totals,K=(l:string,v:any)=><div className="card kpi" key={l}><span>{l}</span><b>{v}</b></div>;
 return <><h1>Daily Summary</h1>
  <div className="card row noprint"><div><label>From</label><input type="date" value={from} max={today} onChange={e=>{setFrom(e.target.value);if(e.target.value>to)setTo(e.target.value)}}/></div>
   <div><label>To</label><input type="date" value={to} max={today} min={from} onChange={e=>setTo(e.target.value)}/></div>
   <div><label>Employee</label><select value={emp} onChange={e=>setEmp(e.target.value)}><option value="">All employees</option>{db.users.filter(x=>x.role!=='ADMIN').map(x=><option key={x.id} value={x.id}>{x.name} ({x.id})</option>)}</select></div>
   <label style={{display:'flex',gap:8,alignItems:'center',margin:'18px 0 0'}}><input type="checkbox" checked={hide} onChange={e=>setHide(e.target.checked)}/>Hide employees with no activity</label></div>
  {err&&<div className="err">{err}</div>}
  {T&&<><div className="grid">{[K('Transactions',T.txns),K('Vehicles served',T.vehicles),K('Petrol',lit(T.petrol)),K('Diesel',lit(T.diesel)),K('Total litres',lit(T.litres)),K('Total sales',inr(T.amount)),...pay.map(p=>K(p,inr(res!.totals.byPayment?.[p]||0)))]}</div>
   <p style={{fontSize:12,color:'var(--mut)'}}>{busy?'Updating… ':''}Combined totals for {dmy(from)}{multi?' to '+dmy(to):''} (India time){T.edited>0?` · ${T.edited} corrected transaction${T.edited>1?'s':''} included at corrected values`:''}.</p></>}
  {multi&&res&&res.days.length>0&&<div className="card"><h3>Combined daily totals</h3><div className="scroll"><table><thead><tr><th>Date</th><th>Transactions</th><th>Vehicles</th><th>Petrol (L)</th><th>Diesel (L)</th><th>Total litres</th><th>Sales</th>{pay.map(p=><th key={p}>{p}</th>)}</tr></thead>
   <tbody>{res.days.map((d:any)=><tr key={d.date}><td>{dmy(d.date)}</td><td>{d.txns}</td><td>{d.vehicles}</td><td>{(+d.petrol).toFixed(2)}</td><td>{(+d.diesel).toFixed(2)}</td><td>{(+d.litres).toFixed(2)}</td><td>{inr(d.amount)}</td>{pay.map(p=><td key={p}>{inr(d.byPayment?.[p]||0)}</td>)}</tr>)}</tbody></table></div></div>}
  <div className="card"><div className="row noprint"><h3 style={{margin:0,flex:'1 1 auto'}}>Employee-wise summary</h3><button className="btn alt" disabled={!rows.length} onClick={xl}>Download Excel (.xlsx)</button><button className="btn" disabled={!rows.length} onClick={pdf}>Download PDF</button></div>
   <div className="scroll"><table><thead><tr><th>Date</th><th>Employee</th><th>Shift</th><th>Clock-in</th><th>Clock-out</th><th>Attendance</th><th>Txns</th><th>Vehicles</th><th>Petrol (L)</th><th>Diesel (L)</th><th>Total (L)</th><th>Sales</th>{pay.map(p=><th key={p}>{p}</th>)}<th></th></tr></thead>
   <tbody>{rows.map(r=><tr key={r.date+r.empId}><td>{dmy(r.date)}</td><td>{r.name}<br/><small>{r.empId}</small></td><td>{r.shift||'-'}</td><td>{r.clockIn||'-'}{r.attDate&&r.attDate!==r.date&&<small> ({dmy(r.attDate)})</small>}</td><td>{r.clockOut||'-'}</td>
    <td>{r.clockStatus?<span className={'pill '+(r.clockStatus==='Clocked out'?'g':r.clockStatus==='Not clocked out'?'r':'')}>{r.clockStatus}</span>:'-'}</td>
    <td>{r.txns}</td><td>{r.vehicles}</td><td>{(+r.petrol).toFixed(2)}</td><td>{(+r.diesel).toFixed(2)}</td><td>{(+r.litres).toFixed(2)}</td><td>{inr(r.amount)}{r.edited>0&&<small style={{color:'var(--warn)'}}> ({r.edited} edited)</small>}</td>{pay.map(p=><td key={p}>{inr(r.byPayment?.[p]||0)}</td>)}
    <td>{r.txns>0&&<button className="btn alt" style={{minHeight:30,padding:'4px 10px'}} onClick={()=>setRec({date:r.date,empId:r.empId})}>Records</button>}</td></tr>)}
    {res&&!rows.length&&<tr><td colSpan={13+pay.length}>No records for this selection.</td></tr>}{!res&&!err&&<tr><td colSpan={13+pay.length}>Loading…</td></tr>}</tbody></table></div></div>
  {recRow&&<Records row={recRow} onClose={()=>setRec(null)}/>}</>}
