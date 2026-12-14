import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync,readdirSync} from 'node:fs';
const rd=p=>readFileSync(p,'utf8'),src=readdirSync('src').filter(f=>/\.(tsx?|js)$/.test(f));
test('heavy libraries are never imported statically by app screens',()=>{
 for(const f of src){const t=rd('src/'+f);if(f==='charts.tsx')continue;
  assert.ok(!/^import[^\n]*from 'recharts'/m.test(t),f+' imports recharts statically');
  assert.ok(!/^import[^\n]*from '(xlsx|jspdf|jspdf-autotable)'/m.test(t),f+' imports an export library statically')}
 assert.match(rd('src/lazyChart.tsx'),/lazy\(\(\)=>import\('\.\/charts'\)\)/);assert.match(rd('src/pages2.tsx'),/await import\('xlsx'\)/);assert.match(rd('src/pages2.tsx'),/import\('jspdf'\)/)});
test('routes are code-split and wrapped in Suspense',()=>{const a=rd('src/App.tsx');for(const m of ['pages2','pages3','pages4','migrate','admin'])assert.match(a,new RegExp("import\\('\\./"+m+"'\\)"));
 assert.ok(!/^import[^\n]*from '\.\/(pages2|pages3|pages4|migrate|admin)'/m.test(a));assert.match(a,/<Suspense/)});
test('data layer: staged start, parallel pages, receipts on demand',()=>{const d=rd('src/db.ts');assert.match(d,/FIRST=\['users'/);assert.match(d,/Promise\.all\(starts\.slice/);assert.ok(!/receipt_data'?,created_by/.test(d.match(/async exp\(\)\{[^\n]*/)[0]));assert.match(d,/fetchReceipt/)});
test('mobile CSS: no page-level horizontal scroll, 16px inputs, 44px targets',()=>{const c=rd('src/styles.css');assert.match(c,/@media\(max-width:760px\)\{[\s\S]*input,select,textarea\{font-size:16px\}/);assert.match(c,/\.card\{overflow-x:auto\}/);assert.match(c,/min-height:44px/);assert.match(c,/prefers-reduced-motion/)});
test('cache headers keep hashed assets immutable; rewrite still skips /assets',()=>{const v=JSON.parse(rd('vercel.json'));assert.ok(v.headers.some(h=>h.source==='/assets/(.*)'&&/immutable/.test(h.headers[0].value)));assert.match(v.rewrites[0].source,/assets/)});
