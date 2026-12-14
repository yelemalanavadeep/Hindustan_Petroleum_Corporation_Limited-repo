import {createRoot} from 'react-dom/client';import {MySessions,AdminSessions} from '../../../src/Sessions';
const v=new URLSearchParams(location.search).get('v');
createRoot(document.getElementById('root')!).render(v==='admin'?<AdminSessions/>:<MySessions u={{name:'Ravi',mfaRequired:v==='mfa'} as any}/>);
