// Bundles the harness with esbuild. Third-party UI libs that the shell imports but these tests never render are stubbed.
import {createRequire} from 'node:module';import fs from 'node:fs';import path from 'node:path';
const need=p=>{for(const b of [process.env.ESBUILD_DIR,'/opt/npm-tools/node_modules','./node_modules'])try{return createRequire(path.resolve(b||'.')+'/x.js')(p)}catch{}throw new Error('esbuild not found (npm install, or set ESBUILD_DIR)')};
const esbuild=need('esbuild'),root=path.resolve(import.meta.dirname,'../..');
const STUB=['lucide-react','react-router-dom','recharts','xlsx','jspdf','jspdf-autotable','@supabase/supabase-js'];
const names=Object.fromEntries(STUB.map(p=>[p,new Set()]));
for(const f of fs.readdirSync(root+'/src').filter(f=>/\.(tsx?|jsx?)$/.test(f)))for(const m of fs.readFileSync(root+'/src/'+f,'utf8').matchAll(/import\s+(?:[\w$]+\s*,?\s*)?(?:\{([^}]*)\})?\s*from\s*'([^']+)'/g))if(names[m[2]]&&m[1])m[1].split(',').map(x=>x.trim().split(/\s+as\s+/)[0]).filter(Boolean).forEach(x=>names[m[2]].add(x));
const stub={name:'stubs',setup(b){
 b.onResolve({filter:/^(lucide-react|react-router-dom|recharts|xlsx|jspdf|jspdf-autotable|@supabase\/supabase-js)$/},a=>({path:a.path,namespace:'stub'}));
 b.onLoad({filter:/.*/,namespace:'stub'},a=>({contents:`const C=()=>null;export default C;${[...names[a.path]].filter(n=>/^[A-Za-z_$][\w$]*$/.test(n)&&n!=='default').map(n=>`export const ${n}=C;`).join('')}export const createClient=()=>({auth:{}});`,loader:'js',resolveDir:root}));
 b.onResolve({filter:/(^|\/)api$/},a=>a.importer.startsWith(root+'/src')&&!a.importer.includes('/tests/')&&a.resolveDir.startsWith(root+'/src')&&/^(\.\.?\/)+api$/.test(a.path)?{path:root+'/tests/ui/mock-api.ts'}:undefined);
}};
await esbuild.build({entryPoints:[root+'/tests/ui/harness.tsx'],bundle:true,outfile:root+'/tests/ui/.dist/harness.js',format:'iife',jsx:'automatic',loader:{'.json':'json'},plugins:[stub],nodePaths:[process.env.REACT_DIR||'/opt/npm-global/lib/node_modules',root+'/node_modules'],define:{'import.meta.env.VITE_SUPABASE_URL':'"https://x.supabase.co"','import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY':'"k"','import.meta.env':'{}'},logLevel:'error'});
console.log('harness built');
