import {createRoot} from 'react-dom/client';import {AdminDashboard} from '../../../src/admin';
createRoot(document.getElementById('root')!).render(<div style={{maxWidth:1200,margin:'0 auto',padding:14}}><AdminDashboard u={{name:'Test Admin',id:'ADM001',uid:'x',role:'ADMIN'} as any}/></div>);
