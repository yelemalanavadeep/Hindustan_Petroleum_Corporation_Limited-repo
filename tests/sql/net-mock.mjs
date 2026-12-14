// Stands in for the three public Supabase network services the health check calls (REST gateway, Auth health, Edge Function gateway).
// Everything else in the health tests (SQL, Edge Function code, shared core) is real. Tell it to fail to see the monitor report the failure.
export const net={fn:{},rest:200,auth:200,authThrow:false,delay:0,calls:[]};
export const reset=()=>{net.fn={};net.rest=200;net.auth=200;net.authThrow=false;net.delay=0;net.calls=[];globalThis.__authAdminDown=false};
export function installFetch(){
 globalThis.fetch=async(url,init={})=>{const u=new URL(url);net.calls.push({m:init.method||'GET',p:u.pathname,host:u.host,key:init.headers?.apikey});
  const done=(status)=>({status,body:{cancel:async()=>{}}});
  const wait=()=>new Promise((_,rej)=>init.signal?.addEventListener('abort',()=>rej(Object.assign(new Error('aborted'),{name:'AbortError'}))));
  if(u.pathname==='/auth/v1/health'){if(net.authThrow)throw new TypeError('fetch failed');return done(net.auth)}
  if(u.pathname==='/rest/v1/')return done(net.rest);
  const m=u.pathname.match(/^\/functions\/v1\/(.+)$/);if(m){if(net.delay)await new Promise(r=>setTimeout(r,net.delay));const v=net.fn[m[1]];if(v==='hang')return wait();if(v==='throw')throw new TypeError('fetch failed');return done(v??204)}
  throw new Error('unexpected request '+url)}}
