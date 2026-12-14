import React from 'react';import {createRoot} from 'react-dom/client';import {HashRouter} from 'react-router-dom';
import App from './App';import './styles.css';
import {loadPublishedContent} from './content/api';import {setPublishedContent} from './content';import {startRuntime} from './content/runtime';
// Preview mode (inside the admin console only): the draft arrives by same-origin message and is never stored or published.
const preview=window.parent!==window&&new URLSearchParams(location.search).has('preview');
const draft=()=>new Promise<any>(done=>{addEventListener('message',e=>{if(e.origin===location.origin&&e.source===window.parent&&e.data?.type==='bp-preview')done(e.data.doc)});window.parent.postMessage({type:'bp-preview-ready'},location.origin)});
// wait briefly for published settings; defaults are used if the database is slow or unreachable
(preview?draft():Promise.race([loadPublishedContent(),new Promise<null>(r=>setTimeout(r,2500,null))])).then(d=>{
 if(preview&&d){d={...d,sections:(d.sections||[]).filter((x:any)=>x.visible).sort((a:any,b:any)=>a.sort-b.sort)};setPublishedContent(d.content||{})}
 createRoot(document.getElementById('root')!).render(<HashRouter><App/></HashRouter>);startRuntime(d)});
