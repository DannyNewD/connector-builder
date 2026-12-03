import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Engine} from '../src/engine.ts';
import {parse} from '../src/sandbox.ts';
import {oracle,sourceDetails} from '../src/sources.ts';
import {startServer} from '../src/server.ts';

test('only Yang Ming JSON is ready on first run; seed passes current contract and reset survives restart',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'seed-test-'));
 try{
  const e=new Engine(dir);await e.init();
  assert.deepEqual(e.sources().filter(s=>s.activeVersion).map(s=>s.id),['yangming']);
  assert.ok(e.sources().filter(s=>s.id!=='yangming').every(s=>s.health==='unbuilt'));
  const s=e.source('yangming'),v=e.active(s)!;
  assert.equal(s.health,'healthy');assert.equal(s.formatVersion,1);
  const events=await e.checked(s,v.code);oracle(s.id,events,true);sourceDetails(s.id,s.sample.body,events);
  const seeds=JSON.parse(await readFile(new URL('../fixtures/approved-parsers.json',import.meta.url),'utf8'));
  assert.deepEqual(Object.keys(seeds),['yangming']);
  for(const t of seeds.yangming.tests)assert.deepEqual(await parse(v.code,t.raw==='$current'?s.sample.body:t.raw,s.container),t.expected);
  const result=await e.trackLive('one','BMOU1468641',async()=>{throw Error('must not fetch')});
  assert.equal(result.ok,false);if(!result.ok)assert.match(result.message,/Парсер для ONE ще не побудований/);
  await assert.rejects(e.trackForChat('one','BMOU1468641'),/Парсер для ONE ще не побудований/);
  await e.reset();const restarted=new Engine(dir);await restarted.init();
  assert.ok(restarted.sources().every(s=>s.health==='unbuilt'&&!s.activeVersion));
 }finally{await rm(dir,{recursive:true,force:true})}
});

test('chat explains an unbuilt source without JSON wrappers or another model call',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'unbuilt-chat-'));
 const app=await startServer(0,new Engine(dir),{async complete(){throw Error('Explicit tool must not need a model for this error')}});
 try{
  const port=(app.server.address() as import('node:net').AddressInfo).port;
  const response=await fetch(`http://127.0.0.1:${port}/api/ask`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({provider:'codex',sourceId:'one',question:'Маршрут BMOU1468641',tool:{tool:'get_route',args:{sourceId:'one',container:'BMOU1468641'}}})});
  const result=await response.json();
  assert.equal(result.answer,'Парсер для ONE ще не побудований — натисніть «Побудувати». Після генерації перегляньте результат і натисніть Approve.');
 }finally{await app.close();await rm(dir,{recursive:true,force:true})}
});
