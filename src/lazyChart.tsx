import {lazy,Suspense} from 'react';
const Chart=lazy(()=>import('./charts'));
// fixed-height placeholder: the page does not jump when the chart code arrives
export const Ch=(p:any)=><Suspense fallback={<div style={{height:p.height||240}}/>}><Chart {...p}/></Suspense>;
