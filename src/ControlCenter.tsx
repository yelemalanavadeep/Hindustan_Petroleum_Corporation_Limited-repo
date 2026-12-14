// Website Control Center: every change is saved to the Supabase draft, then published.
import {useEffect,useState} from 'react';
import {siteApi,SiteDoc} from './content/api';import {pageSlug} from './content/runtime';import {NAV} from './App';
import Preview from './Preview';import History from './History';
import strings from './content/strings.json';
const TABS=['Overview','Intro & owner','Content','Navigation','Pages','Buttons','History'];
const hash=(s:string)=>{let h=5381;for(const c of s)h=((h*33)^c.charCodeAt(0))>>>0;return 't.'+h.toString(36)};
const ROLES=['OWNER','MANAGER','ACCOUNTANT','EMPLOYEE'];
const PAGES=NAV.map(n=>({path:n[0],slug:pageSlug(n[0]),label:n[1]}));
const ALL=[...new Set(Object.values(strings as Record<string,string[]>).flat())];
const when=(s?:string)=>s?new Date(s).toLocaleString('en-IN'):'-';

export default function ControlCenter(){
 const [tab,setTab]=useState('Overview'),[st,setSt]=useState<any>(null),[doc,setDoc]=useState<SiteDoc>({}),[live,setLive]=useState<any>(null),[hist,setHist]=useState<any[]>([]),[err,setErr]=useState(''),[msg,setMsg]=useState(''),[busy,setBusy]=useState(false),[show,setShow]=useState(false),[dirty,setDirty]=useState(false);
 const [q,setQ]=useState(''),[grp,setGrp]=useState(Object.keys(strings)[0]),[slug,setSlug]=useState(PAGES[0].slug);
 const load=async()=>{const s=await siteApi('get'),h=await siteApi('versions',{limit:100}),v=await siteApi('version',{id:s.publishedVersionId});setSt(s);setDoc(s.draft);setHist(h.versions||[]);setLive(v.doc);setDirty(false)};
 const run=async(f:()=>Promise<any>,ok='')=>{setBusy(true);setErr('');setMsg('');try{await f();setMsg(ok)}catch(e:any){setErr(e.message)}setBusy(false)};
 useEffect(()=>{run(load)},[]);
 const edit=(p:Partial<SiteDoc>)=>{setDoc(d=>({...d,...p}));setDirty(true);setMsg('')};
 const save=()=>run(async()=>{await siteApi('save',{doc,baseVersion:st.draftVersion});await load()},'Draft saved.');
 const publish=()=>window.confirm('Publish these changes to everyone?')&&run(async()=>{await siteApi('publish',{baseVersion:st.draftVersion});await load()},'Published. Users see it after they reload.');
 if(!st)return <div className="card">{err?<><div className="err">{err}</div><button className="btn" onClick={()=>run(load)}>Try again</button></>:'Loading website settings…'}</div>;
 const changed=['content','pages','nav','buttons','sections','hiddenCards'].filter(k=>JSON.stringify((st.draft as any)[k]||(k==='content'?{}:[]))!==JSON.stringify(live?.[k]||(k==='content'?{}:[])));
 const content=doc.content||{},sections=doc.sections||[],buttons=doc.buttons||[],hidden=doc.hiddenCards||[];
 const textOf=(o:string)=>{try{return JSON.parse(content[hash(o)])[1] as string}catch{return o}};
 const setText=(o:string,v:string)=>{const c={...content};if(!v||v===o)delete c[hash(o)];else c[hash(o)]=JSON.stringify([o,v]);edit({content:c})};
 const setKey=(k:string,v:string)=>{const c={...content};if(v)c[k]=v;else delete c[k];edit({content:c})};
 // navigation: one flat editable list; groups are rebuilt on every change
 const saved=(doc.nav||[]).flatMap((g:any)=>(g.items||[]).map((i:any)=>({...i,group:g.label})));
 const items:any[]=PAGES.map((p,x)=>saved.find((i:any)=>i.target==='#'+p.path)||{id:p.slug,label:p.label,target:'#'+p.path,sort:x,group:'Menu',visible:true}).sort((a,b)=>a.sort-b.sort);
 const putNav=(list:any[])=>{const names=[...new Set(list.map(i=>i.group||'Menu'))];edit({nav:names.map((label,gs)=>({id:'g'+gs,label,sort:gs,visible:true,items:list.map((i,sort)=>({...i,sort,visible:true})).filter(i=>(i.group||'Menu')===label).map(({group,...i})=>i)}))})};
 const move=<T,>(a:T[],i:number,d:number)=>{const b=[...a],j=i+d;if(j>=0&&j<b.length)[b[i],b[j]]=[b[j],b[i]];return b};
 const Arrows=({on}:{on:(d:number)=>void})=><><button className="btn alt" aria-label="Move up" onClick={()=>on(-1)}>↑</button><button className="btn alt" aria-label="Move down" onClick={()=>on(1)}>↓</button></>;
 const page:any=(doc.pages||[]).find((p:any)=>p.slug===slug)||{slug,title:PAGES.find(p=>p.slug===slug)!.label,visible:true};
 const putPage=(p:any)=>edit({pages:[...(doc.pages||[]).filter((x:any)=>x.slug!==slug),{...page,...p}]});
 const mine=sections.filter((s:any)=>s.page===slug).sort((a:any,b:any)=>a.sort-b.sort);
 const putMine=(list:any[])=>edit({sections:[...sections.filter((s:any)=>s.page!==slug),...list.map((s,sort)=>({...s,sort}))]});
 const putButton=(match:string,p:any)=>{const old=buttons.find((b:any)=>b.match===match)||{id:hash(match).replace('.','-'),match,label:match,target:'#/',visible:true};const next={...old,...p};next.label=next.label.slice(0,60);edit({buttons:[...buttons.filter((b:any)=>b.match!==match),next]})};
 const found=(q?ALL:(strings as any)[grp] as string[]).filter(s=>s.toLowerCase().includes(q.toLowerCase())).slice(0,60);
 return <div>
  <div className="row" style={{flexWrap:'wrap',marginBottom:12}}>{TABS.map(t=><button key={t} className={'btn '+(tab===t?'':'alt')} onClick={()=>{setTab(t);setQ('')}}>{t}</button>)}<span style={{flex:1}}/>
   <button className="btn" disabled={busy||!dirty} onClick={save}>Save draft</button><button className="btn alt" disabled={busy||!dirty} onClick={()=>run(load,'Unsaved edits discarded.')}>Cancel</button><button className="btn alt" onClick={()=>setShow(!show)}>{show?'Close preview':'Preview'}</button><button className="btn" disabled={busy||dirty||!changed.length||!st.canPublish} onClick={publish}>Publish</button></div>
  {err&&<div className="err">{err} <button className="btn alt" onClick={()=>run(load)}>Reload draft</button></div>}{msg&&<div className="ok">{msg}</div>}

  {tab==='Overview'&&<><div className="card"><h3>Website overview</h3><p>{PAGES.length} pages · {sections.length} added sections · {Object.keys(content).length} content edits</p><p>{dirty?'You have unsaved edits.':changed.length?'Unpublished changes in: '+changed.join(', '):'Everything saved is published.'}</p><p>Last published {when(st.publishedAt)} · draft updated {when(st.draftUpdatedAt)}</p>
    <div className="row">{TABS.slice(1).map(t=><button key={t} className="btn alt" onClick={()=>setTab(t)}>{t}</button>)}</div></div>
  </>}

  {tab==='Intro & owner'&&<div className="card"><h3>Intro page, company and owner</h3><p>Save the draft, then publish. Leave a box empty to use the default.</p>
   {([['owner.name','Owner name (replaces it across the website)'],['brand.name','Company name in the sidebar'],['login.title','Company name on the sign-in page'],['intro.title','Intro heading'],['intro.subtitle','Intro subheading'],['intro.body','Intro text'],['intro.button','Intro button label'],['intro.image','Intro image link (https://…)']] as const).map(([k,l])=><div key={k}><label>{l}</label>{k==='intro.body'?<textarea rows={4} maxLength={2000} value={content[k]||''} onChange={e=>setKey(k,e.target.value)}/>:<input maxLength={k==='intro.image'?2000:120} value={content[k]||''} onChange={e=>setKey(k,e.target.value)}/>}</div>)}
   <label>Intro layout</label><select value={content['intro.layout']||'text'} onChange={e=>setKey('intro.layout',e.target.value)}><option value="text">Text with optional picture</option><option value="image">Your image replaces the whole intro</option></select>
   <label>Show intro page</label><select value={content['intro.enabled']||'on'} onChange={e=>setKey('intro.enabled',e.target.value)}><option value="on">Yes</option><option value="off">No</option></select></div>}

  {tab==='History'&&<History hist={hist} base={st.draftVersion} run={run} load={load} dirty={dirty} canPublish={st.canPublish}/>}

  {tab==='Content'&&<div className="card"><h3>Website wording</h3><p>Headings, labels, placeholders, messages and card titles, grouped by source screen. Table data is never changed. Limit: 300 edits.</p>
   <select value={grp} onChange={e=>setGrp(e.target.value)}>{Object.keys(strings).map(g=><option key={g} value={g}>{g}</option>)}</select>
   <input placeholder="Search all wording, then press Enter" onKeyDown={e=>e.key==='Enter'&&setQ(e.currentTarget.value)}/>
   {found.map(o=><div key={grp+o+st.draftVersion}><label>{o}</label><input defaultValue={textOf(o)} maxLength={900} onChange={e=>e.target.value!==textOf(o)&&setText(o,e.target.value)}/></div>)}</div>}

  {tab==='Navigation'&&<div className="card"><h3>Sidebar menu</h3><p>Ticked roles can see an item only if their permissions already allow it. Change Password always stays.</p>
   {items.map((i,x)=>{const set=(p:any)=>putNav(items.map((o,y)=>y===x?{...o,...p}:o)),roles:string[]=i.roles||ROLES;return <div key={i.id+st.draftVersion} className="row" style={{flexWrap:'wrap',marginBottom:10}}>
    <input aria-label="Label" defaultValue={i.label} maxLength={60} onChange={e=>e.target.value.trim()&&e.target.value!==i.label&&set({label:e.target.value})}/>
    <input aria-label="Group" defaultValue={i.group} maxLength={60} onChange={e=>e.target.value!==i.group&&set({group:e.target.value||'Menu'})}/>
    <Arrows on={d=>putNav(move(items,x,d))}/><button className="btn alt" onClick={()=>set({hide:!i.hide})}>{i.hide?'Show':'Hide'}</button>
    {ROLES.map(r=><label key={r}><input type="checkbox" checked={roles.includes(r)} onChange={e=>set({roles:e.target.checked?[...roles,r]:roles.filter(z=>z!==r)})}/>{r}</label>)}</div>})}</div>}

  {tab==='Pages'&&<div className="card"><h3>Page manager</h3><select value={slug} onChange={e=>setSlug(e.target.value)}>{PAGES.map(p=><option key={p.slug} value={p.slug}>{p.label}</option>)}</select>
   <div key={slug+st.draftVersion}><label>Intro heading</label><input defaultValue={page.heading||''} maxLength={120} onChange={e=>putPage({heading:e.target.value})}/><label>Intro description</label><textarea defaultValue={page.desc||''} maxLength={2000} onChange={e=>putPage({desc:e.target.value})}/>
   <label>Hide an existing card (type its exact heading, press Enter)</label><input onKeyDown={e=>{const v=e.currentTarget.value.trim();if(e.key==='Enter'&&v){edit({hiddenCards:[...new Set([...hidden,slug+'|'+v])]});e.currentTarget.value=''}}}/>
   {hidden.filter(h=>h.startsWith(slug+'|')).map(h=><button key={h} className="btn alt" onClick={()=>edit({hiddenCards:hidden.filter(x=>x!==h)})}>Restore {h.split('|')[1]}</button>)}
   <h3>Added sections</h3>{mine.map((s:any,x:number)=>{const set=(p:any)=>putMine(mine.map((o:any,y:number)=>y===x?{...o,...p}:o));return <div key={s.id}><input aria-label="Title" defaultValue={s.title} maxLength={120} onChange={e=>set({title:e.target.value})}/><textarea aria-label="Text" defaultValue={s.body} maxLength={2000} onChange={e=>set({body:e.target.value})}/><div className="row"><Arrows on={d=>putMine(move(mine,x,d))}/><button className="btn alt" onClick={()=>set({visible:!s.visible})}>{s.visible?'Hide':'Restore'}</button></div></div>})}
   <button className="btn" onClick={()=>putMine([...mine,{id:'s'+Date.now().toString(36),page:slug,kind:'custom',visible:true,title:'New section',body:''}])}>Add section</button></div></div>}

  {tab==='Buttons'&&<div className="card"><h3>Button manager</h3><p>Matches buttons by their current wording; actions stay as they are. Order applies inside a button row. Limit: 50.</p>
   <input placeholder="Exact button text, then press Enter to add" onKeyDown={e=>{const v=e.currentTarget.value.trim();if(e.key==='Enter'&&v){putButton(v,{});e.currentTarget.value=''}}}/>
   {buttons.map((b:any)=><div key={b.match+st.draftVersion} className="row" style={{flexWrap:'wrap',marginBottom:10}}><b>{b.match}</b>
    <input aria-label="Label" defaultValue={b.label} maxLength={60} onChange={e=>e.target.value.trim()&&putButton(b.match,{label:e.target.value})}/>
    <input aria-label="Order" type="number" defaultValue={b.order||0} onChange={e=>putButton(b.match,{order:Math.max(-9999,Math.min(9999,Math.trunc(+e.target.value)||0))})}/>
    <button className="btn alt" onClick={()=>putButton(b.match,{off:!b.off})}>{b.off?'Enable':'Disable'}</button><button className="btn alt" onClick={()=>putButton(b.match,{hide:!b.hide})}>{b.hide?'Show':'Hide'}</button>
    <button className="btn alt" onClick={()=>edit({buttons:buttons.filter((x:any)=>x!==b)})}>Reset</button></div>)}</div>}
  {show&&<Preview doc={doc} pages={PAGES}/>}
 </div>;
}
