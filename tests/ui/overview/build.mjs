// Bundles the overview harness (real React, lucide-react and recharts) with esbuild; only the data layer is mocked.
import {createRequire} from 'node:module';import path from 'node:path';import fs from 'node:fs';
const root=path.resolve(import.meta.dirname,'../../..');const esbuild=createRequire(root+'/x.js')('esbuild');const here=import.meta.dirname;
const MAP={api:'mock-api.ts',db:'db-mock.ts',lazyChart:'chart-mock.tsx'};
const swap={name:'swap',setup(b){b.onResolve({filter:/^\.\/(api|db|lazyChart)$/},a=>{if(!a.importer.endsWith('src/AdminOverview.tsx'))return;return{path:here+'/'+MAP[a.path.slice(2)]}})}};
await esbuild.build({entryPoints:[here+'/harness.tsx'],bundle:true,outfile:here+'/.dist/harness.js',format:'iife',jsx:'automatic',plugins:[swap],nodePaths:[root+'/node_modules'],define:{'process.env.NODE_ENV':'"production"'},logLevel:'error'});
const css=fs.readdirSync(root+'/dist/assets').filter(f=>f.endsWith('.css')).map(f=>fs.readFileSync(root+'/dist/assets/'+f,'utf8')).join('\n');
fs.writeFileSync(here+'/.dist/index.html',`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script src="harness.js"></script></body></html>`);
console.log('overview harness built');
