import http from 'node:http';import {readFile,stat} from 'node:fs/promises';import {existsSync,mkdirSync} from 'node:fs';import {dirname,join,normalize,extname,resolve} from 'node:path';import {fileURLToPath} from 'node:url';
import * as A from './auth.mjs';
const COOKIE='bp_sid',MIME={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.json':'application/json','.woff2':'font/woff2'};
const cookies=h=>Object.fromEntries((h||'').split(';').map(s=>s.trim().split('=')).filter(x=>x[0]).map(([k,...v])=>[k,v.join('=')]));
const send=(res,status,obj,extra={})=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra});res.end(JSON.stringify(obj))};
const body=req=>new Promise((ok,no)=>{let b='';req.on('data',d=>{b+=d;if(b.length>10000){no(new A.AuthError(413,'Request too large.'));req.destroy()}});req.on('end',()=>{try{ok(b?JSON.parse(b):{})}catch{no(new A.AuthError(400,'Bad request.'))}})});

export function createServer({db,distDir,secureCookie=false}){
 const setCookie=(t,maxAge)=>`${COOKIE}=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secureCookie?'; Secure':''}`;
 return http.createServer(async(req,res)=>{
  try{
   const url=new URL(req.url,'http://x'),p=url.pathname;
   if(!p.startsWith('/api/'))return serveStatic(req,res,p,distDir);
   const token=cookies(req.headers.cookie)[COOKIE]||'';
   const user=A.sessionUser(db,token);
   if(req.method==='POST'&&!/^application\/json/.test(req.headers['content-type']||''))throw new A.AuthError(415,'JSON required.');
   const b=req.method==='POST'?await body(req):{};
   const needUser=()=>{if(!user)throw new A.AuthError(401,'Please sign in.','UNAUTHENTICATED');return user};
   const needOwner=()=>{if(needUser().role!=='OWNER')throw new A.AuthError(403,'Only the owner can do this.','FORBIDDEN');return user};
   const route=req.method+' '+p;
   // A temporary-password session may do nothing except change its password, read itself, or sign out.
   if(user&&user.mustChange&&!['GET /api/auth/me','POST /api/auth/logout','POST /api/auth/change-password'].includes(route))throw new A.AuthError(403,'You must change your temporary password first.','PASSWORD_CHANGE_REQUIRED');
   switch(route){
    case 'GET /api/auth/me':return send(res,200,{user:user||null});
    case 'POST /api/auth/login':{const r=A.login(db,b.userId,b.password);return send(res,200,{user:r.user},{'Set-Cookie':setCookie(r.token,43200)})}
    case 'POST /api/auth/activate':{const r=A.activate(db,b.userId,b.code,b.password);return send(res,200,{user:r.user},{'Set-Cookie':setCookie(r.token,43200)})}
    case 'POST /api/auth/logout':A.logout(db,token);return send(res,200,{ok:true},{'Set-Cookie':setCookie('',0)});
    case 'POST /api/auth/change-password':A.changePassword(db,needUser(),token,b.current,b.password);return send(res,200,{ok:true});
    case 'POST /api/auth/reset':return send(res,200,A.resetPassword(db,b.userId,b.code,b.password));
    case 'GET /api/rates':needUser();return send(res,200,A.listRates(db));
    case 'POST /api/rates':return send(res,200,A.saveRate(db,needOwner(),b.fuel,b.rate));
    case 'GET /api/admin/accounts':needOwner();return send(res,200,{accounts:A.listAccounts(db)});
    case 'POST /api/admin/accounts':{const o=needOwner();const code=A.createAccount(db,{id:b.userId,role:b.role,name:b.name},o.id);return send(res,201,{code})}
    case 'POST /api/admin/import':{const o=needOwner();return send(res,200,A.importAccounts(db,b.accounts,o.id))}
    case 'POST /api/admin/setup-code':{const o=needOwner();return send(res,200,{code:A.issueSetupCode(db,b.userId,o.id)})}
    case 'POST /api/admin/reset-code':{const o=needOwner();return send(res,200,{code:A.issueResetCode(db,b.userId,o.id)})}
    case 'POST /api/admin/disable':A.setDisabled(db,needOwner(),b.userId,true);return send(res,200,{ok:true});
    case 'POST /api/admin/enable':A.setDisabled(db,needOwner(),b.userId,false);return send(res,200,{ok:true});
    case 'GET /api/admin/next-id':needOwner();return send(res,200,{id:A.nextEmployeeId(db)});
    case 'POST /api/admin/create':{const o=needOwner();return send(res,201,A.createWithTempPassword(db,{id:b.userId,role:b.role||'EMPLOYEE',name:b.name},o.id))}
    case 'POST /api/admin/reset-temp':return send(res,200,A.resetToTempPassword(db,needOwner(),b.userId));
    case 'POST /api/admin/revoke-sessions':return send(res,200,{revoked:A.revokeAllSessions(db,needOwner(),b.userId)});
    case 'POST /api/admin/change-id':return send(res,200,A.changeUserId(db,needOwner(),b.userId,b.newId));
    case 'POST /api/admin/delete-login':return send(res,200,A.deleteLogin(db,needOwner(),b.userId));
    case 'POST /api/admin/delete-access':return send(res,200,A.deleteLoginAndAccess(db,needOwner(),b.userId));
    case 'GET /api/admin/audit':needOwner();return send(res,200,{audit:A.accountAudit(db,url.searchParams.get('limit'))});
    default:return send(res,404,{error:'Not found.'})}
  }catch(e){
   if(e instanceof A.AuthError)return send(res,e.status,{error:e.message,code:e.code});
   console.error('server error:',e.message);// never log request bodies
   return send(res,500,{error:'Server error.'})}
 })}

async function serveStatic(req,res,p,distDir){
 if(!distDir||!existsSync(distDir)){res.writeHead(404);return res.end('Build the app first (npm run build) or use npm run dev.')}
 let f=normalize(join(distDir,p==='/'?'index.html':p));
 if(!resolve(f).startsWith(resolve(distDir))){res.writeHead(403);return res.end()}
 try{if((await stat(f)).isDirectory())f=join(f,'index.html')}catch{f=join(distDir,'index.html')}
 try{const d=await readFile(f);res.writeHead(200,{'Content-Type':MIME[extname(f)]||'application/octet-stream','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'same-origin'});res.end(d)}catch{res.writeHead(404);res.end()}}

if(process.argv[1]===fileURLToPath(import.meta.url)){
 const path=process.env.BP_DB_PATH||'data/auth.sqlite';mkdirSync(dirname(path),{recursive:true});
 const db=A.openStore(path),port=+process.env.PORT||8787,dist=join(dirname(fileURLToPath(import.meta.url)),'..','dist');
 createServer({db,distDir:dist,secureCookie:process.env.BP_COOKIE_SECURE==='1'}).listen(port,process.env.HOST||'127.0.0.1',()=>console.log('BHARATH PETROLEUM server on port '+port+' - auth database: '+path));
}
