// Pure attendance maths (no browser/Supabase imports, so it is unit-tested). Times are HH:MM text in the station's local day.
export const QUICK_CANCEL_MIN=10;   // must equal `quick` in bp_cancel_attendance
// Minutes between two HH:MM values. A result below zero means the span crossed midnight (night shift), so one day is added.
export const mins=(a,b)=>{const[h1,m1]=a.split(':').map(Number),[h2,m2]=b.split(':').map(Number);const d=h2*60+m2-h1*60-m1;return d<0?d+1440:d};
export const breakMins=a=>(a.breaks||[]).filter(b=>b.e).reduce((s,b)=>s+mins(b.s,b.e),0);
export const workedMins=a=>a.in&&a.out?Math.max(0,mins(a.in,a.out)-breakMins(a)):null;
export const workedLabel=a=>{const m=workedMins(a);return m===null?'-':(m/60).toFixed(2)+' h'};
// Which cancel/correct options apply to an attendance entry right now. `inAt`/`outAt` are the exact action times (ISO) when known.
export function cancelOptions(a,now=Date.now(),hasReviewPerm=false){
 if(!a||a.status||!a.in)return{cancelIn:false,cancelOut:false,quickIn:false,quickOut:false};
 const q=ts=>!!ts&&now-new Date(ts).getTime()<=QUICK_CANCEL_MIN*60000&&now>=new Date(ts).getTime();
 const quickIn=q(a.inAt),quickOut=q(a.outAt),hasBreaks=(a.breaks||[]).length>0;
 return{cancelOut:!!a.out&&(quickOut||hasReviewPerm),cancelIn:!a.out&&!hasBreaks&&(quickIn||hasReviewPerm),quickIn,quickOut}}
