import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parse,validate} from '../src/sandbox.ts';
import {Engine} from '../src/engine.ts';
import {oracle,container,hash,fixture} from '../src/sources.ts';
import type {Event} from '../src/model.ts';

test('parser isolation: host APIs absent, dynamic escape and infinite loop rejected',async()=>{
  assert.deepEqual(await parse('function parse(){return [typeof process,typeof require,typeof fetch]}','{}',container),['undefined','undefined','undefined']);
  await assert.rejects(parse('function parse(){return this.constructor.constructor("return process")()}','{}',container));
  await assert.rejects(parse('function parse(){while(true){}}','{}',container),/timed out|resource limit/);
});

test('silent empty, misclassified transport, and wrong control timeline fail',()=>{
  assert.throws(()=>validate([],container),/empty/);
  const event:Event={container,eventType:'EQUIPMENT',eventCode:'ARRI',eventTime:'2026-11-25T07:14:00',timeZone:null,classifier:'ACT',location:'SAVANNAH'};
  assert.throws(()=>validate([event],container),/TRANSPORT/);
  assert.throws(()=>oracle('yangming',[{...event,eventType:'TRANSPORT'}]),/semantic/);
});

test('ONE rejects port-name misclassification and retries with the failing code and precise mismatch',async()=>{
  const rows=JSON.parse((await fixture('one')).body).data.filter((r:any)=>r.eventLocalPortDate);
  const codes=['GTOT','ARRI','LOAD','DEPA','ARRI','DISC','GTOT','GTIN'];
  const events:Event[]=rows.map((r:any,i:number)=>({container:'BMOU1468641',eventType:['ARRI','DEPA'].includes(codes[i])?'TRANSPORT':'EQUIPMENT',eventCode:codes[i],eventTime:r.eventLocalPortDate.slice(0,19),timeZone:null,classifier:'ACT',location:r.yard.yardName}));
  oracle('one',events);
  events[3]={...events[3],eventCode:'LOAD',eventType:'EQUIPMENT'};
  assert.throws(()=>oracle('one',events),/Event 3: expected .*DEPA.*actual .*LOAD/);
  const code=`function parse(){return ${JSON.stringify(events)}}`;
  const dir=await mkdtemp(join(tmpdir(),'one-feedback-'));const prompts:string[]=[];
  try{
    const e=new Engine(dir,{async generate(prompt){prompts.push(prompt);return {code,diagnosis:'reproduced port-name bug',tests:[]}}});
    await e.init();await e.reset();const job=e.build(e.source('one'));await e.queue;
    assert.equal(job.status,'failed');assert.equal(prompts.length,3);
    assert.ok(prompts[1].includes(code));assert.match(prompts[1],/Event 3: expected .*DEPA.*actual .*LOAD/);
  }finally{await rm(dir,{recursive:true,force:true})}
});

test('three attempts maximum, restart marks unfinished jobs failed',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'connector-test-'));let calls=0;
  try{
    const e=new Engine(dir,{async generate(){calls++;throw Error('provider unavailable')}});await e.init();await e.reset();
    const s=e.source('yangming');const job=e.build(s);await e.queue;
    assert.equal(calls,3);assert.equal(job.status,'failed');assert.equal(s.autoBlocked,true);assert.equal(s.activeVersion,undefined);
    job.status='running';s.jobId=job.id;e.save();
    const restarted=new Engine(dir);assert.equal(restarted.state.jobs[0].status,'failed');assert.equal(restarted.source(s.id).jobId,undefined);
  }finally{await rm(dir,{recursive:true,force:true})}
});

test('stale proposal cannot activate; rejected proposals block automated retries',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'connector-test-'));
  try{
    const e=new Engine(dir);await e.init();await e.reset();const s=e.source('yangming');
    const p={id:'candidate',sourceId:s.id,baseVersion:undefined,sampleHash:hash(e.body(s)),diff:'',fixtures:[],validation:{passed:true,tests:3},status:'pending',code:'function parse(){return []}',diagnosis:'test',tests:[]};
    e.state.proposals.push(p);s.proposalId=p.id;e.format(s.id,2);
    await assert.rejects(e.approve(p.id,'reviewer'),/Stale/);assert.equal(s.activeVersion,undefined);
    e.reject(p.id,'reviewer');assert.equal(p.status,'rejected');assert.equal(s.autoBlocked,true);
  }finally{await rm(dir,{recursive:true,force:true})}
});
