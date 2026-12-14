// Test harness: renders the REAL AdminOverview against an in-page Supabase mock whose data comes from window.__cfg
// (fixtures produced by running the real migration SQL in PGlite). The test page mutates __cfg and fires realtime events.
import {createRoot} from 'react-dom/client';import AdminOverview from '../../../src/AdminOverview';
const w=window as any,q=new URLSearchParams(location.search);
const perms=(q.has('perms')?q.get('perms')!:'platform.accounts,platform.security,platform.recovery,platform.permissions').split(',').filter(Boolean);
w.__nav=[];
createRoot(document.getElementById('root')!).render(<div style={{padding:12}}><AdminOverview u={{uid:'u1',id:'ADM1',name:'Admin',role:'ADMIN',perms,aal:q.get('aal')||'aal2'} as any} go={(t:string)=>w.__nav.push(t)}/></div>);
