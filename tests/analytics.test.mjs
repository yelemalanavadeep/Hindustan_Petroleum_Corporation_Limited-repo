import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import * as A from '../src/analytics.js';
const tx=(o={})=>({ts:'2026-12-10T06:00:00Z',empId:'E1',fuel:'Petrol',amount:100,litres:1,pay:'Cash',vehicle:'Car',reg:'ap01',...o});
test('business day is IST; weeks start on Monday',()=>{
 assert.equal(A.istDay('2026-12-09T18:29:59Z'),'2026-12-09');assert.equal(A.istDay('2026-12-09T18:30:00Z'),'2026-12-10');
 assert.equal(A.weekStart('2026-12-13'),'2026-12-07');assert.equal(A.weekStart('2026-12-07'),'2026-12-07')});
test('totals are exact and split by fuel',()=>{
 const r=A.prepare([tx({amount:0.1}),tx({amount:0.2}),tx({fuel:'Diesel',amount:50,litres:0.5})]),t=A.totals(r);
 assert.equal(t.sales,50.3);assert.equal(t.petrol,0.3);assert.equal(t.dieselL,0.5);assert.equal(t.count,3)});
test('permissions: own-only users never get other rows; read_all gets everything',()=>{
 const txs=[tx(),tx({empId:'E2'})],att=[{empId:'E1'},{empId:'E2'}];
 const own=A.scope({id:'E1',perms:['tx.read_own','attendance.read_own']},txs,att);assert.equal(own.txs.length,1);assert.equal(own.att.length,1);
 const all=A.scope({id:'O',perms:['tx.read_all','attendance.read_all']},txs,att);assert.equal(all.txs.length,2);assert.equal(all.att.length,2);
 const acc=A.scope({id:'AC',perms:['tx.read_all']},txs,att);assert.equal(acc.att.length,0);
 assert.equal(A.scope({id:'AD',perms:[]},txs,att).txs.length,0)});
test('date, employee and fuel filters combine',()=>{
 const r=A.prepare([tx(),tx({empId:'E2'}),tx({fuel:'Diesel'}),tx({ts:'2026-01-01T06:00:00Z'})]);
 assert.equal(A.filterRows(r,{from:'2026-12-01',to:'2026-12-31',emp:'E1',fuel:'Petrol'}).length,1)});
test('an edited transaction replaces its old values',()=>{
 assert.equal(A.totals(A.prepare([tx()])).sales,100);
 const edited=A.totals(A.prepare([tx({amount:250,fuel:'Diesel'})]));assert.equal(edited.sales,250);assert.equal(edited.petrol,0);assert.equal(edited.count,1)});
test('ranges and comparisons',()=>{
 assert.deepEqual(A.previousRange(A.rangeFor('7d','2026-12-10')),{from:'2026-11-27',to:'2026-12-03'});
 assert.equal(A.previousRange(A.rangeFor('all','2026-12-10')),null);
 assert.deepEqual(A.rangeFor('custom','2026-12-10','2026-12-05','2026-12-01'),{from:'2026-12-01',to:'2026-12-05'});
 const p=A.periods('2026-03-31');assert.equal(p[2].pt,'2026-02-28');assert.equal(p[3].pt,'2025-03-31');
 assert.equal(A.change(150,100),50);assert.equal(A.change(5,0),null)});
test('trends have no gaps, group by every step and coarsen long ranges',()=>{
 const r=A.prepare([tx({ts:'2026-11-30T06:00:00Z'}),tx()]);
 assert.equal(A.trend(r,'day','2026-11-30','2026-12-10').points.length,11);
 assert.equal(A.trend(r,'week','','').points.length,2);
 assert.deepEqual(A.trend(r,'month','','').points.map(p=>p.name),['2026-11','2026-12']);
 assert.equal(A.trend(r,'year','','').points[0].Sales,200);
 assert.notEqual(A.trend(r,'day','2020-01-01','2026-12-10').step,'day');
 assert.deepEqual(A.trend([],'day','','').points,[]);
 const y=A.yearOnYear(r,'2026-12-10');assert.equal(y[10]['2026'],100);assert.equal(y[10]['2025'],0)});
test('grouping by payment and vehicle',()=>{
 const r=A.prepare([tx(),tx({pay:'UPI',amount:300,vehicle:'Bike'})]);
 assert.equal(A.groupBy(r,'pay')[0].name,'UPI');assert.equal(A.groupBy(r,'vehicle').length,2)});
test('attendance: breaks removed, night shifts, open and marked days',()=>{
 const s=A.attendanceStats([{empId:'E1',date:'2026-12-09',in:'22:00',out:'06:00',breaks:[{s:'01:00',e:'01:30'}]},
  {empId:'E1',date:'2026-12-10',in:'09:00',out:''},{empId:'E1',date:'2026-12-08',in:'',out:'',status:'Absent'}]);
 assert.deepEqual(s.byEmp[0],{empId:'E1',present:2,marked:1,open:1,mins:450});assert.equal(s.byDay[0].Hours,7.5)});
test('screen uses real records only and is permission-gated and lazy',()=>{
 const p=readFileSync('src/AnalyticsPage.tsx','utf8'),a=readFileSync('src/App.tsx','utf8');
 assert.match(p,/D\.get\(\)/);assert.match(p,/A\.scope\(u,db\.txs,db\.att\)/);
 assert.match(a,/\['\/analytics','Analytics',BarChart3,\['tx\.read_all','tx\.read_own'\]\]/);assert.match(a,/import\('\.\/AnalyticsPage'\)/)});
