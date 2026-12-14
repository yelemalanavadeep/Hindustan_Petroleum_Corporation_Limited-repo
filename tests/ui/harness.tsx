import {createRoot} from 'react-dom/client';
import {useState} from 'react';
import ControlCenter from '../../src/ControlCenter';
import {loadPublishedContent} from '../../src/content/api';
import {startRuntime,applyNav} from '../../src/content/runtime';
const q=new URLSearchParams(location.search);
// Stand-in for a staff screen: plain headings, a card, buttons and a table cell (business data), no real data layer.
function Site(){const [n,setN]=useState(0);
 return <main><h2>Dashboard</h2><div className="card"><h3>Today's Sales</h3><p>Total</p><table><tbody><tr><td>Fuel Rates</td></tr></tbody></table></div>
  <div className="row"><button id="save" onClick={()=>setN(n+1)}>Save</button><button id="export" onClick={()=>setN(n+100)}>Export</button><button id="logout">Logout</button><span id="count">{n}</span></div>
  <input placeholder="Search records"/><pre id="nav">{JSON.stringify(applyNav([['/','Dashboard',0,null],['/txs','Transactions',0,null],['/rates','Fuel Rates',0,null],['/password','Change Password',0,null]] as any,(q.get('role')||'OWNER')).map((x:any)=>[x[1],x.group]))}</pre></main>}
const root=document.getElementById('root')!;
if(q.get('mode')==='admin')createRoot(root).render(<ControlCenter/>);
else loadPublishedContent().then(d=>{createRoot(root).render(<Site/>);startRuntime(d)});
