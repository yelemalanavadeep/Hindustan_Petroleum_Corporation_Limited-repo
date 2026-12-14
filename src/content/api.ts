// Browser side of website content. Uses only the existing Edge Function caller and the publishable key.
// Supabase is the only store for content (no browser storage).
import {fn,supabase,configured} from '../api';
import {CONTENT_KEYS,ContentKey} from './defaults';
import {setPublishedContent} from './index';
export type SiteDoc={content?:Record<string,string>;pages?:any[];nav?:any[];buttons?:any[];sections?:any[];hiddenCards?:string[]};
export const siteApi=<T=any>(action:string,body:Record<string,any>={})=>fn<T>('site-content',{action,...body});
/** Public, read-only: loads the PUBLISHED content (anon-readable) into the content() helper. Failure is silent: defaults remain. */
export async function loadPublishedContent():Promise<SiteDoc|null>{
 if(!configured)return null;
 try{const {data,error}=await supabase.from('site_published').select('doc').eq('id',1).maybeSingle();if(error||!data)return null;
  const c=(data.doc?.content||{}) as Record<string,string>,m:Partial<Record<ContentKey,string>>={};
  for(const k of CONTENT_KEYS)if(typeof c[k]==='string')m[k]=c[k];setPublishedContent(m);return data.doc as SiteDoc}catch{return null}}
