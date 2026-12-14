// Bundles the REAL src/ApprovalCenter.tsx with esbuild. Only the data layer (./api, ./auth.js) and the icon set are replaced;
// Modal and CodeCard are cut verbatim out of src/admin.tsx so the real dialog markup is under test.
import {createRequire} from 'node:module';import path from 'node:path';import fs from 'node:fs';
const root=path.resolve(import.meta.dirname,'../../..');const here=import.meta.dirname;
const esbuild=createRequire('/opt/npm-tools/x.js')('esbuild');
const admin=fs.readFileSync(root+'/src/admin.tsx','utf8').split('\n');
const grab=n=>{const i=admin.findIndex(l=>l.startsWith('export function '+n));if(i<0)throw new Error('missing '+n);let j=i;if(n==='CodeCard'){while(!admin[j].trim().endsWith('</div>}'))j++}return admin.slice(i,j+1).join('\n')};
fs.mkdirSync(here+'/.dist',{recursive:true});
fs.writeFileSync(here+'/.dist/admin-parts.tsx',`const when=(s?:string|number|null)=>s?new Date(s).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}):'-';\n${grab('CodeCard')}\n${grab('Modal')}\n`);
const swap={name:'swap',setup(b){
 b.onResolve({filter:/^\.\/admin$/},a=>a.importer.endsWith('ApprovalCenter.tsx')?{path:here+'/.dist/admin-parts.tsx'}:null);
 b.onResolve({filter:/^\.\/api$/},()=>({path:here+'/mock-api.ts'}));
 b.onResolve({filter:/^\.\/auth\.js$/},()=>({path:here+'/auth-shim.ts'}));
 b.onResolve({filter:/^lucide-react$/},()=>({path:here+'/icons.tsx'}));}};
fs.writeFileSync(here+'/auth-shim.ts',"export {recoveryApi} from './mock-api';");
await esbuild.build({entryPoints:[here+'/harness.tsx'],bundle:true,outfile:here+'/.dist/harness.js',format:'iife',jsx:'automatic',plugins:[swap],nodePaths:['/opt/npm-tools/node_modules'],define:{'process.env.NODE_ENV':'"production"'},logLevel:'error'});
// the app's real stylesheet minus the tailwind directives
const css=fs.readFileSync(root+'/src/styles.css','utf8').replace(/@tailwind [a-z]+;/g,'');
fs.writeFileSync(here+'/.dist/index.html',`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script src="harness.js"></script></body></html>`);
console.log('approval harness built');
