// Pure analytics maths (no browser/Supabase imports, so it is unit-tested). Input is the RLS-filtered cache of real records.
// Business days are Asia/Kolkata (UTC+5:30, no daylight saving), the same rule as the server's daily summary. Weeks start on Monday.
// Money is added in whole paise and litres in millionths, so totals never drift.
import {workedMins} from './attendance.js';
const IST=330*60000,DAY=864e5;
export const istDay=ts=>new Date(new Date(ts).getTime()+IST).toISOString().slice(0,10);
const ms=d=>Date.parse(d+'T00:00:00Z'),iso=n=>new Date(n).toISOString().slice(0,10);
export const addDays=(d,n)=>iso(ms(d)+n*DAY);
export const weekStart=d=>addDays(d,-((new Date(ms(d)).getUTCDay()+6)%7));
const shiftMonths=(d,n)=>{const[y,m,day]=d.split('-').map(Number),last=new Date(Date.UTC(y,m+n,0)).getUTCDate();return iso(Date.UTC(y,m-1+n,Math.min(day,last)))};
export const bucketOf=(d,g)=>g==='day'?d:g==='week'?weekStart(d):g==='month'?d.slice(0,7):d.slice(0,4);

/** Who may see what. Mirrors the database policies; the database (RLS) is what enforces it. */
export function scope(user,txs,att){
 const has=p=>!!user.perms?.includes(p),allTx=has('tx.read_all'),allAtt=has('attendance.read_all');
 return{allTx,allAtt,
  txs:allTx?txs:has('tx.read_own')?txs.filter(t=>t.empId===user.id):[],
  att:allAtt?att:has('attendance.read_own')?att.filter(a=>a.empId===user.id):[]}}

/** One pass that pre-computes day, hour and integer amounts. */
export const prepare=txs=>txs.map(t=>{const x=new Date(new Date(t.ts).getTime()+IST).toISOString();
 return{day:x.slice(0,10),hour:+x.slice(11,13),p:Math.round(t.amount*100),u:Math.round(t.litres*1e6),fuel:t.fuel,empId:t.empId,pay:t.pay||'Unknown',vehicle:t.vehicle||'Unknown',reg:(t.reg||'').trim().toUpperCase()}});

export const filterRows=(rows,{from='',to='',emp='',fuel=''}={})=>rows.filter(r=>(!from||r.day>=from)&&(!to||r.day<=to)&&(!emp||r.empId===emp)&&(!fuel||r.fuel===fuel));
export function totals(rows){let p=0,u=0,pu=0,du=0,pp=0,dp=0;
 for(const r of rows){p+=r.p;u+=r.u;if(r.fuel==='Petrol'){pu+=r.u;pp+=r.p}else if(r.fuel==='Diesel'){du+=r.u;dp+=r.p}}
 return{count:rows.length,sales:p/100,litres:u/1e6,petrolL:pu/1e6,dieselL:du/1e6,petrol:pp/100,diesel:dp/100,avg:rows.length?Math.round(p/rows.length)/100:0}}

export function groupBy(rows,key){const m=new Map();
 for(const r of rows){const k=r[key];let g=m.get(k);if(!g)m.set(k,g={name:k,count:0,p:0,u:0});g.count++;g.p+=r.p;g.u+=r.u}
 return[...m.values()].map(g=>({name:g.name,count:g.count,sales:g.p/100,litres:g.u/1e6})).sort((a,b)=>b.sales-a.sales)}

/** Date window for a preset. '' means unbounded. */
export function rangeFor(preset,today,from='',to=''){
 if(preset==='today')return{from:today,to:today};
 if(preset==='7d')return{from:addDays(today,-6),to:today};
 if(preset==='30d')return{from:addDays(today,-29),to:today};
 if(preset==='month')return{from:today.slice(0,8)+'01',to:today};
 if(preset==='year')return{from:today.slice(0,4)+'-01-01',to:today};
 if(preset==='custom')return from&&to&&from>to?{from:to,to:from}:{from,to};
 return{from:'',to:''}}
/** Window of the same length immediately before; null when the range is open-ended. */
export function previousRange({from,to}){if(!from||!to)return null;const n=(ms(to)-ms(from))/DAY+1;return{from:addDays(from,-n),to:addDays(from,-1)}}

/** Today / week / month / year to date, each with the matching earlier period. */
export function periods(today){const ws=weekStart(today),mf=today.slice(0,8)+'01',yf=today.slice(0,4)+'-01-01';
 return[
  {label:'Today',vs:'yesterday',from:today,to:today,pf:addDays(today,-1),pt:addDays(today,-1)},
  {label:'This week',vs:'same days last week',from:ws,to:today,pf:addDays(ws,-7),pt:addDays(today,-7)},
  {label:'This month',vs:'same days last month',from:mf,to:today,pf:shiftMonths(mf,-1),pt:shiftMonths(today,-1)},
  {label:'This year',vs:'same dates last year',from:yf,to:today,pf:shiftMonths(yf,-12),pt:shiftMonths(today,-12)}]}
export const change=(now,before)=>before?Math.round((now-before)/before*1000)/10:null;

const nextBucket=(k,g)=>g==='day'?addDays(k,1):g==='week'?addDays(k,7):g==='month'?shiftMonths(k+'-01',1).slice(0,7):String(+k+1);
/** Gap-free time series. Very long ranges move to a coarser step so charts stay readable and fast. */
export function trend(rows,g,from,to,max=370){
 let lo=from,hi=to;
 if(!lo||!hi){let a='',b='';for(const r of rows){if(!a||r.day<a)a=r.day;if(!b||r.day>b)b=r.day}lo=lo||a;hi=hi||b}
 if(!lo||!hi||lo>hi)return{step:g,points:[]};
 const order=['day','week','month','year'],days=(ms(hi)-ms(lo))/DAY+1,size={day:1,week:7,month:30,year:365};
 let i=order.indexOf(g);while(i<3&&days/size[order[i]]>max)i++;const step=order[i];
 const m=new Map();for(let k=bucketOf(lo,step),end=bucketOf(hi,step);k<=end;k=nextBucket(k,step))m.set(k,{name:k,count:0,p:0,pp:0,dp:0,pu:0,du:0});
 for(const r of rows){if(r.day<lo||r.day>hi)continue;const x=m.get(bucketOf(r.day,step));if(!x)continue;x.count++;x.p+=r.p;
  if(r.fuel==='Petrol'){x.pp+=r.p;x.pu+=r.u}else if(r.fuel==='Diesel'){x.dp+=r.p;x.du+=r.u}}
 return{step,points:[...m.values()].map(x=>({name:x.name,Sales:x.p/100,Transactions:x.count,Petrol:x.pp/100,Diesel:x.dp/100,'Petrol litres':x.pu/1e6,'Diesel litres':x.du/1e6}))}}

/** This calendar year against the previous one, month by month. Future months of this year are left empty. */
export function yearOnYear(rows,today){const y=+today.slice(0,4),cur=+today.slice(5,7),a=Array(12).fill(0),b=Array(12).fill(0);
 for(const r of rows){const yr=+r.day.slice(0,4),m=+r.day.slice(5,7)-1;if(yr===y)a[m]+=r.p;else if(yr===y-1)b[m]+=r.p}
 return['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].map((name,i)=>({name,[y-1]:b[i]/100,[y]:i<cur?a[i]/100:null}))}

export const hourly=rows=>{const h=Array(24).fill(0);for(const r of rows)h[r.hour]++;return h.map((n,i)=>({name:i+'h',Transactions:n}))};

/** Attendance per employee. Open shifts (no clock-out) count as a day present but add no hours. */
export function attendanceStats(att,{from='',to='',emp=''}={}){const m=new Map(),days=new Map();
 for(const a of att){if((from&&a.date<from)||(to&&a.date>to)||(emp&&a.empId!==emp))continue;
  let g=m.get(a.empId);if(!g)m.set(a.empId,g={empId:a.empId,present:0,marked:0,open:0,mins:0});
  if(a.in){g.present++;const w=workedMins(a);if(w===null)g.open++;else{g.mins+=w;days.set(a.date,(days.get(a.date)||0)+w)}}else if(a.status)g.marked++}
 return{byEmp:[...m.values()],byDay:[...days].sort().map(([name,v])=>({name,Hours:Math.round(v/6)/10}))}}
