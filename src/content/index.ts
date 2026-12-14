// Read side of dynamic content. Part 1: defaults only (no network, no behaviour change).
// Part 2/4 will fill `published` from Supabase; callers do not change.
import {CONTENT_DEFAULTS,ContentKey} from './defaults';
let published: Partial<Record<ContentKey,string>> = {};
export const setPublishedContent=(m:Partial<Record<ContentKey,string>>)=>{published={...m}};
export const content=(k:ContentKey):string=>{const v=published[k];return typeof v==='string'&&v.trim()!==''?v:CONTENT_DEFAULTS[k]};
