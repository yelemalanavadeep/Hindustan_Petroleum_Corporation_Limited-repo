// Analytics screen. Reads the same Supabase cache as the rest of the app (row-level security applied, refreshed by Realtime), so edits show up without a reload.
import {useMemo,useState} from 'react';
import {Ch} from './lazyChart';
import * as D from './db';import {User} from './db';
import * as A from './analytics.js';

const inr=(n:number)=>'₹'+n.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const lit=(n:number)=>n.toLocaleString('en-IN',{maximumFractionDigits:2})+' L';
const num=(n:number)=>n.toLocaleString('en-IN');
const delta=(now:number,before:number)=>{const c=A.change(now,before);return c===null?(now?'no earlier sales':'no sales'):(c>0?'▲ ':c<0?'▼ ':'')+Math.abs(c)+'%'};
const Card=({title,children,empty}:{title:string;children:any;empty?:boolean})=><div className="card"><h3>{title}</h3>{empty?<p style={{color:'var(--mut)'}}>No records for these filters.</p>:children}</div>;
const K=({l,v,s}:{l:string;v:string;s?:string})=><div className="card kpi"><span>{l}</span><b>{v}</b>{s&&<small style={{color:'var(--mut)'}}>{s}</small>}</div>;
const Table=({head,rows}:{head:string[];rows:(string|number)[][]})=><div className="scroll" style={{maxHeight:360,overflowY:'auto'}}><table><thead><tr>{head.map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={i}>{r.map((c,j)=><td key={j}>{c}</td>)}</tr>)}</tbody></table></div>;

export function Analytics({u}:{u:User}){
 const [preset,setPreset]=useState('30d'),[from,setFrom]=useState(''),[to,setTo]=useState(''),[emp,setEmp]=useState(''),[fuel,setFuel]=useState(''),[step,setStep]=useState('day');
 const db=D.get(),today=A.istDay(Date.now());
 const s=useMemo(()=>A.scope(u,db.txs,db.att),[u,db.txs,db.att]);
 const rows=useMemo(()=>A.prepare(s.txs),[s]);
 const empSel=s.allTx?emp:'';   // people who may only see their own records get no employee choice
 const showAtt=s.allAtt||!s.allTx;   // e.g. an accountant sees all sales but not everyone's attendance: hide it rather than show zeros
 const name=useMemo(()=>new Map(db.users.map((x):[string,string]=>[x.id,x.name])),[db.users]);
 const who=(id:string)=>id==='-'?'Other staff (names hidden)':name.get(id)||(id===u.id?u.name:id);

 const v=useMemo(()=>{
  const r=A.rangeFor(preset,today,from,to),pick=A.filterRows(rows,{emp:empSel,fuel}),cur=A.filterRows(pick,r),prevR=A.previousRange(r);
  const t=A.trend(cur,step,r.from,r.to);
  // with one employee selected, the combined business is shown next to them
  let versus:any[]=[];
  if(empSel){const base=A.filterRows(rows,{...r,fuel}),all=A.trend(base,step,r.from,r.to),own=A.trend(cur,all.step,all.points[0]?r.from||base.reduce((m:string,x:any)=>!m||x.day<m?x.day:m,''):r.from,r.to||base.reduce((m:string,x:any)=>x.day>m?x.day:m,''));
   const mine=new Map(own.points.map((p:any):[string,number]=>[p.name,p.Sales]));versus=all.points.map((p:any)=>({name:p.name,Employee:mine.get(p.name)||0,'All employees':p.Sales}))}
  const att=A.attendanceStats(s.att,{...r,emp:empSel});
  const sales=new Map(A.groupBy(cur,'empId').map((g:any):[string,any]=>[g.name,g])),work=new Map(att.byEmp.map((a:any):[string,any]=>[a.empId,a]));
  const staff=[...new Set([...sales.keys(),...work.keys()])].filter(id=>id!=='-'||sales.has(id)).map((id:any)=>({id,g:sales.get(id) as any,a:work.get(id) as any})).sort((a,b)=>(b.g?.sales||0)-(a.g?.sales||0));
  return{r,cur,t,versus,att,staff,total:A.totals(cur),
   prev:prevR?A.totals(A.filterRows(pick,prevR)):null,
   business:empSel?A.totals(A.filterRows(rows,{...r,fuel})):null,
   periods:A.periods(today).map((p:any)=>({...p,now:A.totals(A.filterRows(pick,p)),before:A.totals(A.filterRows(pick,{from:p.pf,to:p.pt}))})),
   yoy:A.yearOnYear(pick,today),fuels:A.groupBy(cur,'fuel'),pays:A.groupBy(cur,'pay'),vehicles:A.groupBy(cur,'vehicle'),regs:A.groupBy(cur.filter((x:any)=>x.reg),'reg').slice(0,20),hours:A.hourly(cur)}
 },[rows,s,preset,from,to,empSel,fuel,step,today]);

 const T=v.total,none=!T.count,y=today.slice(0,4);
 const staffIds=[...new Set([...db.users.filter(x=>x.role==='EMPLOYEE').map(x=>x.id),...s.txs.map(t=>t.empId)])].filter(x=>x!=='-');
 const hours=v.att.byEmp.reduce((a:number,x:any)=>a+x.mins,0)/60,present=v.att.byEmp.reduce((a:number,x:any)=>a+x.present,0);
 return <><h1>{s.allTx?'Business analytics':'My analytics'}</h1>
  <div className="card noprint"><div className="row">
   <div><label>Date range</label><select value={preset} onChange={e=>setPreset(e.target.value)}><option value="today">Today</option><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option><option value="month">This month</option><option value="year">This year</option><option value="all">All time</option><option value="custom">Custom dates</option></select></div>
   {preset==='custom'&&<><div><label>From</label><input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></div><div><label>To</label><input type="date" value={to} onChange={e=>setTo(e.target.value)}/></div></>}
   {s.allTx&&<div><label>Employee</label><select value={emp} onChange={e=>setEmp(e.target.value)}><option value="">All employees</option>{staffIds.map(id=><option key={id} value={id}>{who(id)} ({id})</option>)}</select></div>}
   <div><label>Fuel type</label><select value={fuel} onChange={e=>setFuel(e.target.value)}><option value="">All fuels</option>{[...new Set([...D.fuels(),...s.txs.map(t=>t.fuel)])].map(f=><option key={f}>{f}</option>)}</select></div>
   <div><label>Trend step</label><select value={step} onChange={e=>setStep(e.target.value)}><option value="day">Daily</option><option value="week">Weekly</option><option value="month">Monthly</option><option value="year">Yearly</option></select></div>
  </div></div>

  <h2>Current periods</h2>
  <div className="grid">{v.periods.map((p:any)=><K key={p.label} l={p.label} v={inr(p.now.sales)} s={`${num(p.now.count)} sales · ${delta(p.now.sales,p.before.sales)} vs ${p.vs}`}/>)}</div>

  <h2>Selected range</h2>
  <div className="grid">
   <K l="Total sales" v={inr(T.sales)} s={v.prev?delta(T.sales,v.prev.sales)+' vs previous period':undefined}/>
   <K l="Transactions" v={num(T.count)} s={v.prev?delta(T.count,v.prev.count)+' vs previous period':undefined}/>
   <K l="Litres" v={lit(T.litres)} s={v.prev?delta(T.litres,v.prev.litres)+' vs previous period':undefined}/>
   <K l="Average sale" v={inr(T.avg)}/>
   <K l="Petrol" v={lit(T.petrolL)} s={inr(T.petrol)}/>
   <K l="Diesel" v={lit(T.dieselL)} s={inr(T.diesel)}/>
   {showAtt&&<><K l="Days present" v={num(present)}/><K l="Working hours" v={hours.toFixed(2)+' h'}/></>}
   {v.business&&<K l="Share of business sales" v={v.business.sales?(T.sales/v.business.sales*100).toFixed(1)+'%':'-'} s={'Business: '+inr(v.business.sales)}/>}
  </div>
  {v.t.step!==step&&<p style={{color:'var(--mut)',fontSize:13}}>This range is long, so trends are grouped by {v.t.step}.</p>}

  <div className="grid2">
   <Card title="Sales trend (₹)" empty={none}><Ch kind="line" data={v.t.points} series={['Sales']}/></Card>
   <Card title="Transaction trend" empty={none}><Ch kind="line" data={v.t.points} series={['Transactions']} decimals={false}/></Card>
   <Card title="Petrol and diesel sales (₹)" empty={none}><Ch kind="bar" data={v.t.points} series={['Petrol','Diesel']}/></Card>
   <Card title="Petrol and diesel litres" empty={none}><Ch kind="bar" data={v.t.points} series={['Petrol litres','Diesel litres']}/></Card>
   {empSel&&<Card title={who(empSel)+' and all employees (₹)'} empty={!v.versus.length}><Ch kind="line" data={v.versus} series={['Employee','All employees']}/></Card>}
   <Card title={`Month by month: ${+y-1} and ${y} (₹)`}><Ch kind="bar" data={v.yoy} series={[String(+y-1),y]}/></Card>
   <Card title="Fuel split (₹)" empty={none}><Ch kind="donut" data={v.fuels.map((f:any)=>({name:f.name,value:f.sales}))}/><Table head={['Fuel','Sales count','Litres','Amount']} rows={v.fuels.map((f:any)=>[f.name,f.count,lit(f.litres),inr(f.sales)])}/></Card>
   <Card title="Payment methods (₹)" empty={none}><Ch kind="donut" data={v.pays.map((p:any)=>({name:p.name,value:p.sales}))}/><Table head={['Method','Transactions','Amount','Share']} rows={v.pays.map((p:any)=>[p.name,p.count,inr(p.sales),T.sales?(p.sales/T.sales*100).toFixed(1)+'%':'-'])}/></Card>
   <Card title="Transactions by vehicle type" empty={none}><Ch kind="bar" data={v.vehicles.map((x:any)=>({name:x.name,Transactions:x.count}))} series={['Transactions']} decimals={false}/><Table head={['Vehicle','Transactions','Litres','Amount']} rows={v.vehicles.map((x:any)=>[x.name,x.count,lit(x.litres),inr(x.sales)])}/></Card>
   <Card title="Top registrations by sales" empty={!v.regs.length}><Table head={['Registration','Transactions','Litres','Amount']} rows={v.regs.map((x:any)=>[x.name,x.count,lit(x.litres),inr(x.sales)])}/></Card>
   <Card title="Transactions by hour of day" empty={none}><Ch kind="bar" data={v.hours} series={['Transactions']} decimals={false}/></Card>
   {showAtt&&<Card title="Working hours by day" empty={!v.att.byDay.length}><Ch kind="bar" data={v.att.byDay} series={['Hours']}/></Card>}
  </div>

  <Card title={s.allTx?'Employee performance':'My performance'} empty={!v.staff.length}>
   {s.allTx&&v.staff.length>1&&<Ch kind="bar" data={v.staff.slice(0,12).map(x=>({name:who(x.id),Sales:x.g?.sales||0}))} series={['Sales']}/>}
   <Table head={['Employee','Transactions','Litres','Sales','Days present','Hours','Open shifts','Marked days']} rows={v.staff.map(x=>{const seen=s.allAtt||x.id===u.id;
    return[who(x.id),x.g?.count||0,lit(x.g?.litres||0),inr(x.g?.sales||0),seen?x.a?.present||0:'-',seen?((x.a?.mins||0)/60).toFixed(2):'-',seen?x.a?.open||0:'-',seen?x.a?.marked||0:'-']})}/>
   <p style={{color:'var(--mut)',fontSize:12,marginTop:8}}>Hours cover completed shifts, with breaks removed. The fuel filter does not apply to attendance.</p>
  </Card>
 </>}
