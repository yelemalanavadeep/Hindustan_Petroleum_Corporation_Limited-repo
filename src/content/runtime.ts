// Applies PUBLISHED website settings on top of the existing UI. Presentation only: no handler, route guard or permission changes.
import {session} from '../db';
import type {SiteDoc} from './api';
let doc:SiteDoc={};
export const siteDoc=()=>doc;
const original=new WeakMap<Node,string>(),wrote=new WeakMap<Node,string>();
const KEEP=/^(log ?in|log ?out|sign ?in|sign ?out)$/i;   // sign-in/out buttons can be renamed but never hidden or disabled
/** Sidebar: rename, group, reorder, hide per role. It can only restrict what the role already sees. */
export function applyNav<T extends [string,string,...any[]]>(items:T[],role:string):(T&{group?:string})[]{
 const cfg=new Map<string,any>();
 (doc.nav||[]).forEach((g:any,gi:number)=>(g.items||[]).forEach((i:any)=>cfg.set(i.target,{...i,group:g.label,gs:g.sort??gi})));
 return items.map((n,x)=>({n,x,c:cfg.get('#'+n[0])}))
  .filter(({n,c})=>n[0]==='/password'||role==='ADMIN'||!c||(!c.hide&&(!c.roles||c.roles.includes(role))))
  .sort((a,b)=>(a.c?.gs??99)-(b.c?.gs??99)||(a.c?.sort??a.x)-(b.c?.sort??b.x))
  .map(({n,c})=>{const r=[...n] as any;if(c){r[1]=c.label;r.group=c.group}return r});
}
export function startRuntime(d:SiteDoc|null){
 if(!d)return;doc=d;
 const text=new Map<string,string>();
 for(const [k,v] of Object.entries(d.content||{}))if(k.startsWith('t.'))try{const [a,b]=JSON.parse(v);text.set(a,b)}catch{}
 const buttons=new Map<string,any>((d.buttons||[]).map((b:any)=>[b.match,b]));
 const swap=(s:string)=>{const t=s.trim(),r=text.get(t);return r===undefined?s:s.replace(t,()=>r)};
 const apply=()=>{
  if(location.hash.startsWith('#/admin'))return;
  const root=document.getElementById('root')!,w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  for(let n=w.nextNode();n;n=w.nextNode()){
   const p=n.parentElement!;
   // table cells hold business data; an <option> without value would change what is submitted
   if(p.closest('td,textarea,[data-custom]')||(p.tagName==='OPTION'&&!p.hasAttribute('value')))continue;
   const v=n.nodeValue!;if(wrote.get(n)===v)continue;const next=swap(v);if(next!==v){n.nodeValue=next;wrote.set(n,next)}
  }
  root.querySelectorAll('[placeholder],[title],[aria-label]').forEach(e=>['placeholder','title','aria-label'].forEach(a=>{const v=e.getAttribute(a);if(v&&swap(v)!==v)e.setAttribute(a,swap(v))}));
  root.querySelectorAll<HTMLElement>('button,a.btn').forEach(e=>{
   if(!original.has(e))original.set(e,(e.textContent||'').trim());
   const b=buttons.get(original.get(e)!);if(!b)return;
   const w=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);
   for(let n=w.nextNode();n;n=w.nextNode())if(n.nodeValue!.trim()===b.match&&b.label!==b.match)n.nodeValue=b.label;
   e.style.order=b.order?String(b.order):'';if(KEEP.test(original.get(e)!))return;
   e.style.display=b.hide?'none':'';
   if(b.off){e.setAttribute('aria-disabled','true');e.style.opacity='.5'}
  });
  // page title/description, hidden cards and added sections
  const main=root.querySelector('main');if(!main)return;
  const slug=pageSlug(location.hash.slice(1)),page=(d.pages||[]).find((p:any)=>p.slug===slug);
  const hidden=new Set((d.hiddenCards||[]) as string[]);
  main.querySelectorAll<HTMLElement>('.card').forEach(c=>{const h=c.querySelector('h2,h3')?.textContent?.trim();if(h&&hidden.has(slug+'|'+h))c.style.display='none'});
  const key=slug+(session()?.role||'');
  let box=main.querySelector<HTMLElement>(':scope>[data-custom]');
  if(box?.dataset.key===key)return;box?.remove();
  box=document.createElement('div');box.dataset.custom='';box.dataset.key=key;
  const add=(title:string,body:string)=>{const c=document.createElement('div');c.className='card';const h=document.createElement('h3'),p=document.createElement('p');h.textContent=title;p.textContent=body;p.style.whiteSpace='pre-wrap';c.append(h,p);box!.append(c)};
  if(page&&(page.heading||page.desc))add(page.heading||page.title,page.desc||'');
  (d.sections||[]).filter((s:any)=>s.page===slug&&s.kind==='custom').forEach((s:any)=>add(s.title,s.body));
  main.prepend(box);
 };
 document.addEventListener('click',e=>{if((e.target as HTMLElement).closest('[aria-disabled="true"]')){e.preventDefault();e.stopPropagation()}},true);
 let queued=false;const run=()=>{if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;apply()})};
 new MutationObserver(run).observe(document.getElementById('root')!,{subtree:true,childList:true,characterData:true});
 addEventListener('hashchange',run);run();
}
export const pageSlug=(path:string)=>path.split('?')[0].replace(/^\//,'').replace(/[^a-z0-9-]/g,'-')||'home';
