import test from 'node:test';import assert from 'node:assert/strict';import {calcTx} from '../src/money.js';
test('amount to litres',()=>{const c=calcTx('amount',100,105);assert.equal(c.litres,0.952381);assert.equal(c.amount,100)});
test('litres to amount',()=>{assert.equal(calcTx('litres',5,105).amount,525);assert.equal(calcTx('litres',10,105).amount,1050)});
test('no float drift',()=>{assert.equal(calcTx('litres',0.3,100.10).amount,30.03);assert.equal(calcTx('amount',1,3).litres,0.333333)});
test('rejects zero, negative, junk',()=>{for(const v of [0,-5,'abc','1e3'])assert.throws(()=>calcTx('amount',v,105));assert.throws(()=>calcTx('amount',10,0))});
test('historical rate preserved after rate change',()=>{const tx=[];const rate={p:105};const add=()=>tx.push({rate:rate.p,...calcTx('litres',5,rate.p)});add();rate.p=110;add();assert.deepEqual(tx.map(t=>[t.rate,t.amount]),[[105,525],[110,550]])});
test('rounding half-up at 6 dp',()=>{assert.equal(calcTx('amount',2,3).litres,0.666667)});
