// Edit dialog for a saved fuel sale. Every figure is recalculated and every rule re-checked on the server; this form only collects the corrected values.
import {useEffect,useState} from 'react';
import * as D from './db';import {User,Tx,VEHICLES,PAYMENTS,NOZZLES} from './db';
const inr=(n:number)=>'₹'+(+n).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const dt=(s:string)=>new Date(s).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'});
const uniq=(a:string[],cur:string)=>cur&&!a.includes(cur)?[cur,...a]:a;
const LABEL:Record<string,string>={fuel:'Fuel',nozzle:'Nozzle',rate:'Rate',litres:'Litres',amount:'Amount',payment:'Payment',vehicle:'Vehicle',registration:'Registration',dispenserLitres:'Dispenser litres',notes:'Notes'};
const diff=(p:any,n:any)=>Object.keys(LABEL).filter(k=>String(p?.[k]??'')!==String(n?.[k]??'')).map(k=>`${LABEL[k]}: ${p?.[k]??'-'} → ${n?.[k]??'-'}`);
export function EditTx({u,t,onClose}:{u:User;t:Tx;onClose:()=>void}){
 const [fuel,setFuel]=useState(t.fuel),[nz,setNz]=useState(t.nozzle),[mode,setMode]=useState<'amount'|'litres'>(t.mode),[val,setVal]=useState(String(t.mode==='amount'?t.amount:t.litres)),
  [pay,setPay]=useState(t.pay),[veh,setVeh]=useState(t.vehicle),[reg,setReg]=useState(t.reg),[disp,setDisp]=useState(t.dispLitres===undefined?'':String(t.dispLitres)),[notes,setNotes]=useState(t.notes),
  [reason,setReason]=useState(''),[key]=useState(()=>crypto.randomUUID()),[busy,setBusy]=useState(false),[err,setErr]=useState(''),[hist,setHist]=useState<Awaited<ReturnType<typeof D.txHistory>>>([]);
 useEffect(()=>{if(t.ver)D.txHistory(t).then(setHist).catch(()=>{})},[t.id,t.ver]);
 const nozzles=NOZZLES.filter(n=>n.fuel===fuel),fuels=uniq(D.sellableFuels(),t.fuel),v=+val;
 // live preview only when the fuel is unchanged (the record keeps its original rate). For a different fuel the server applies the rate that was in effect when the sale was made.
 let c:{litres:number;amount:number}|null=null;if(fuel===t.fuel&&v>0&&t.rate>0){try{c=D.calc(mode,v,t.rate)}catch{c=null}}
 const submit=async()=>{if(busy)return;setBusy(true);setErr('');
  try{await D.editTx(u,t,{fuel,nozzle:nz,mode,value:v,pay,dispLitres:disp?+disp:undefined,vehicle:veh,reg,notes,reason:reason.trim(),key});onClose()}
  catch(e:any){setErr(e.message);setBusy(false)}};
 const ok=v>0&&reason.trim().length>0&&!!pay&&!!veh&&!!nz;
 return <div role="dialog" aria-modal="true" style={{position:'fixed',inset:0,background:'#10212b8c',zIndex:50,display:'flex',alignItems:'flex-start',justifyContent:'center',overflowY:'auto',padding:12}}>
  <div className="card" style={{width:'min(620px,100%)',margin:'24px 0'}}>
   <h3 style={{marginTop:0}}>Edit {t.id}</h3>
   <p style={{fontSize:12,color:'var(--mut)',margin:'0 0 6px'}}>Recorded {dt(t.ts)} by {t.empId} · original rate {inr(t.rate)}/L. Totals are recalculated by the server and every change is kept in the audit history.</p>
   <div className="row"><div><label>Fuel</label><select value={fuel} onChange={e=>{const f=e.target.value;setFuel(f);const n=NOZZLES.filter(x=>x.fuel===f);if(!n.some(x=>x.id===nz))setNz(n[0]?.id||'')}}>{fuels.map(x=><option key={x}>{x}</option>)}</select></div>
    <div><label>Nozzle</label><select value={nz} onChange={e=>setNz(e.target.value)}>{uniq(nozzles.map(n=>n.id),fuel===t.fuel?t.nozzle:'').map(id=><option key={id} value={id}>{id}</option>)}</select></div></div>
   <div className="row"><div><label>Entered as</label><select value={mode} onChange={e=>setMode(e.target.value as any)}><option value="amount">Amount (₹)</option><option value="litres">Litres</option></select></div>
    <div><label>{mode==='amount'?'Amount (₹)':'Litres'}</label><input type="number" inputMode="decimal" min="0" step="any" value={val} onChange={e=>setVal(e.target.value)}/></div></div>
   {c?<div className="calc">Litres: <b>{c.litres.toFixed(6)}</b> · Amount: <b>{inr(c.amount)}</b> at {inr(t.rate)}/L</div>:fuel!==t.fuel&&<div className="calc">Changing the fuel re-prices this sale at the {fuel} rate that applied when it was made; the server shows the result after saving.</div>}
   <div className="row"><div><label>Payment</label><select value={pay} onChange={e=>setPay(e.target.value)}>{uniq(PAYMENTS,t.pay).map(x=><option key={x}>{x}</option>)}</select></div>
    <div><label>Vehicle type</label><select value={veh} onChange={e=>setVeh(e.target.value)}>{uniq(VEHICLES,t.vehicle).map(x=><option key={x}>{x}</option>)}</select></div></div>
   <div className="row"><div><label>Registration</label><input value={reg} onChange={e=>setReg(e.target.value)} maxLength={20}/></div>
    <div><label>Dispenser-shown litres</label><input type="number" step="any" min="0" value={disp} onChange={e=>setDisp(e.target.value)}/></div></div>
   <label>Notes</label><textarea value={notes} maxLength={500} onChange={e=>setNotes(e.target.value)}/>
   <label>Reason for this correction (required)</label><input value={reason} maxLength={300} onChange={e=>setReason(e.target.value)}/>
   {err&&<div className="err">{err}</div>}
   <div className="row" style={{marginTop:12}}><button className="btn" disabled={busy||!ok} onClick={submit}>{busy?'Saving…':'Save changes'}</button><button className="btn alt" disabled={busy} onClick={onClose}>Cancel</button></div>
   {hist.length>0&&<><h4>Edit history</h4><div className="scroll" style={{maxHeight:180}}><table><tbody>{hist.map(h=><tr key={h.rev}><td>#{h.rev}</td><td>{dt(h.at)}<br/>{h.by}</td><td>{diff(h.prev,h.next).map((x,i)=><div key={i}>{x}</div>)}<i>{h.reason}</i></td></tr>)}</tbody></table></div></>}
  </div></div>}
