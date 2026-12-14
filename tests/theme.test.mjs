import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
test('HPCL theme and name',()=>{
 const css=read('src/styles.css');assert.match(css,/--bp-blue:#003B70/);assert.match(css,/--bp-yellow:#E31E24/);
 for(const f of['src/styles.css','src/charts.tsx','src/AdminPortal.tsx','src/App.tsx','index.html','admin.html'])assert.doesNotMatch(read(f),/#009FE3|#FADC06|bharath petroleum/i,f);
});
