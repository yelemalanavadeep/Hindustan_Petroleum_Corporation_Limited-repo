// The Part 1 audit script must run, stay read-only, and return well-formed checks. It deliberately does NOT assert
// specific findings, so it stays valid after later parts change the project.
import test from 'node:test';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';import {readFileSync} from 'node:fs';
const run=(...a)=>execFileSync('node',['scripts/part1-audit.mjs',...a],{encoding:'utf8',env:{...process.env,NODE_NO_WARNINGS:'1'}});
test('part1-audit --json returns well-formed, uniquely named checks',()=>{
 const j=JSON.parse(run('--json'));assert.ok(j.checks.length>=20);
 const ids=new Set();for(const c of j.checks){assert.match(c.id,/^[A-Z0-9_]+$/);assert.ok(!ids.has(c.id),'duplicate '+c.id);ids.add(c.id);
  assert.ok(['FINDING','OK','INFO'].includes(c.status));assert.ok(typeof c.title==='string'&&c.title.length);assert.ok(typeof c.evidence==='string'&&c.evidence.length)}
 assert.equal(j.counts.FINDING+j.counts.OK+j.counts.INFO,j.checks.length)});
test('part1-audit text report prints a summary line and exits 0',()=>{assert.match(run(),/Summary: \d+ findings, \d+ ok, \d+ informational/)});
test('part1-audit is read-only (no write, delete or network calls in its source)',()=>{
 const s=readFileSync('scripts/part1-audit.mjs','utf8');
 for(const bad of ['writeFileSync','appendFileSync','unlinkSync','rmSync','mkdirSync','renameSync','fetch(','http.request','child_process'])assert.ok(!s.includes(bad),bad)});
