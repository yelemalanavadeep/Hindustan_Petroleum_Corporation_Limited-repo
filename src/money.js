// Exact decimal money/litre maths using BigInt (no floating point). Policy: half-up; litres 6 dp, money 2 dp.
export const POLICY='v1-half-up-litres6-money2';
const R=(n,d)=>{const q=n/d,r=n%d;return r*2n>=d?q+1n:q};
const scaled=(x,s)=>{const t=String(x);if(!/^\d+(\.\d+)?$/.test(t))throw new Error('Invalid number.');const[i,f='']=t.split('.'),p=f+'0'.repeat(s+1);let n=BigInt(i+p.slice(0,s));if(p[s]>='5')n+=1n;return n};
export function calcTx(mode,value,rate){
 const rp=scaled(rate,2);if(rp<=0n)throw new Error('Invalid rate.');
 const v=scaled(value,mode==='amount'?2:6);if(v<=0n)throw new Error('Value must be greater than zero.');
 if(mode==='amount'){const lm=R(v*1000000n,rp);return{litres:Number(lm)/1e6,amount:Number(v)/100}}
 const ap=R(v*rp,1000000n);return{litres:Number(v)/1e6,amount:Number(ap)/100}}
