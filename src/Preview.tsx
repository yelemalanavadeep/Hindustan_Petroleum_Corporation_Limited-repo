// Shows the real website with the unsaved/unpublished draft applied.
import {useEffect,useRef,useState} from 'react';
export default function Preview({doc,pages}:{doc:any;pages:{path:string;label:string}[]}){
 const [path,setPath]=useState(pages[0].path),[n,setN]=useState(0),[phone,setPhone]=useState(false),frame=useRef<HTMLIFrameElement>(null),latest=useRef(doc);latest.current=doc;
 useEffect(()=>{const on=(e:MessageEvent)=>{const w=frame.current?.contentWindow;if(e.origin===location.origin&&e.source===w&&e.data?.type==='bp-preview-ready')w!.postMessage({type:'bp-preview',doc:latest.current},location.origin)};addEventListener('message',on);return()=>removeEventListener('message',on)},[]);
 return <div className="card"><h3>Live preview</h3><p>Sign in inside the preview with a role that can open the page. Actions taken there are real.</p>
  <div className="row"><select value={path} onChange={e=>setPath(e.target.value)}>{pages.map(p=><option key={p.path} value={p.path}>{p.label}</option>)}</select><button className="btn alt" onClick={()=>setN(n+1)}>Refresh</button><button className="btn alt" onClick={()=>setPhone(!phone)}>{phone?'Desktop width':'Phone width'}</button></div>
  <iframe ref={frame} key={path+n+JSON.stringify(doc)} title="Website preview" src={'/?preview=1#'+path} style={{width:phone?390:'100%',maxWidth:'100%',height:640,border:'1px solid #cfe3ee',borderRadius:8}}/></div>}
