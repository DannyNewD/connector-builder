import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Engine} from '../src/engine.ts';
import {startServer} from '../src/server.ts';
import {fixture,sourceDetails,liveCarriers,htmlLiveReason,mutate} from '../src/sources.ts';
import {validate} from '../src/sandbox.ts';
import {route,history} from '../src/tracking.ts';
import type {Event} from '../src/model.ts';

const event=(fields:Partial<Event>={}):Event=>({container:'TEST1234567',eventType:'EQUIPMENT',eventCode:'OTHER',eventTime:'2026-12-01T10:00:00',timeZone:null,classifier:'UNKNOWN',location:'UNKNOWN',...fields});

test('optional details preserve old events and reject malformed new fields',()=>{
  validate([event()],'TEST1234567');
  const rich=event({description:'SAMPLING',locationName:'MANILA',countryName:'PHILIPPINES',locationCode:'PHMNL',facilityName:'MICT',portRole:'TS'});
  validate([rich],'TEST1234567');
  assert.equal(history([rich],{}).events[0].description,'SAMPLING');
  assert.equal(route([event({...rich,eventCode:'LOAD',classifier:'ACT',location:'MANILA'})]).ports[0].role,'TS');
  for(const field of ['description','locationName','countryName','locationCode','facilityName']){
    for(const value of [null,12,'',' ', 'x'.repeat(501)])assert.throws(()=>validate([event({[field]:value})],'TEST1234567'),/Invalid/);
  }
  assert.throws(()=>validate([event({portRole:'GUESS' as any})],'TEST1234567'),/Invalid port role/);
});

test('ONE detail gate detects yard-only loss, missing country and explicit port roles',()=>{
  const raw=JSON.stringify({data:[
    {eventName:'Vessel Arrival at Port of Discharge',eventLocalPortDate:'2026-12-01T10:00:00.000Z',location:{locationName:'MANILA',countryName:'PHILIPPINES',code:'PHMNL'},yard:{yardName:'MICT'}},
    {eventName:'Departure from Transshipment Port',eventLocalPortDate:'2026-12-02T10:00:00.000Z',location:{locationName:'SINGAPORE',countryName:'SINGAPORE',code:'SGSIN'},yard:null},
    {eventName:'WEIGHING',eventLocalPortDate:''}
  ]});
  const events=[event({location:'MANILA · PHILIPPINES · MICT',locationName:'MANILA',countryName:'PHILIPPINES',locationCode:'PHMNL',facilityName:'MICT',portRole:'POD'}),
    event({eventTime:'2026-12-02T10:00:00',location:'SINGAPORE · SINGAPORE',locationName:'SINGAPORE',countryName:'SINGAPORE',locationCode:'SGSIN',portRole:'TS'})];
  sourceDetails('one',raw,events);
  sourceDetails('one',raw.replace('"data":','"milestones":'),events);
  for(const change of [{location:'MICT'},{countryName:undefined},{portRole:undefined},{locationName:'Invented'}]){
    assert.throws(()=>sourceDetails('one',raw,[{...events[0],...change},events[1]]),/details omitted or changed/);
  }
  assert.throws(()=>sourceDetails('one',raw,[events[0]]),/dated source rows/);
});

test('ThPA detail gate retains named inspections, skips undated/footer rows and accepts format 2',async()=>{
  const capture=await fixture('thpa');
  const events=[event({eventTime:'2026-11-18T10:37:29',description:'DISCHARGE'}),event({eventTime:'2026-11-24T19:52:37',description:'AGRICULTURAL(TOTAL)'})];
  sourceDetails('thpa',capture.body,events);
  sourceDetails('thpa',mutate(capture,2),events);
  assert.throws(()=>sourceDetails('thpa',capture.body,events.map(({description,...e})=>e)),/details omitted/);
  const raw='<table><tr><td>TEST1234567</td><td>1</td><td>SAMPLING</td><td>2026-12-01 10:00:00</td></tr><tr><td>TEST1234567</td><td>1</td><td>WEIGHING</td><td></td></tr><tr><th>INVOICE ISSUED</th><th>Y</th></tr></table>';
  sourceDetails('thpa',raw,[event({description:'SAMPLING'})]);
  sourceDetails('thpa',raw.replace('SAMPLING','WEIGHING'),[event({description:'WEIGHING'})]);
  sourceDetails('thpa',raw.replace('SAMPLING','NEW INSPECTION'),[event({description:'NEW INSPECTION'})]);
});

test('new build rejects omitted descriptions while approved legacy ThPA remains valid',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'details-build-'));
  try{
    const cntr='TCKU7986020';
    const events=[event({container:cntr,eventCode:'DISC',classifier:'ACT',eventTime:'2026-11-18T10:37:29'}),event({container:cntr,eventTime:'2026-11-24T19:52:37'})];
    const code=`function parse(){return ${JSON.stringify(events)}}`,prompts:string[]=[];
    const engine=new Engine(dir,{async generate(prompt){prompts.push(prompt);return {code,diagnosis:'unit test of legacy omission',tests:[]}}});
    await engine.init();const s=engine.source('thpa');
    s.activeVersion='legacy';s.versions.push({id:'legacy',code,approvedAt:'2026-12-03',reviewer:'test',proposalId:'test'});
    assert.equal((await engine.track('thpa',cntr)).events.length,2);
    const job=engine.build(s);await engine.queue;
    assert.equal(job.status,'failed');assert.match(job.error!,/description/);
    assert.equal(s.activeVersion,'legacy');assert.equal(s.proposalId,undefined);
    assert.match(prompts[1],/details omitted or changed/);
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('HTML live capability is explicit, never fetches, and chat preserves descriptions and geography',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'details-api-'));const engine=new Engine(dir);
  const rich=event({description:'CUSTOMS SAMPLING',location:'MANILA · PHILIPPINES · MICT',locationName:'MANILA',countryName:'PHILIPPINES',facilityName:'MICT'});
  engine.trackForChat=async()=>({events:[rich],mode:'live',fetchedAt:'2026-12-03T13:00:00Z'} as any);
  const app=await startServer(0,engine,{async complete(prompt){
    assert.match(prompt,/CUSTOMS SAMPLING = митний відбір проб/);
    assert.match(prompt,/completion is not confirmed/);
    const data=JSON.parse(prompt.split('\nDATA: ')[1]);
    assert.deepEqual(JSON.parse(data.result.content[0].text).events,[rich]);
    return {answer:'Митний відбір проб у MANILA, PHILIPPINES; завершення не підтверджено.'};
  }});
  try{
    const base=`http://127.0.0.1:${(app.server.address() as any).port}`;
    const sources=await (await fetch(base+'/api/sources')).json();
    assert.equal(sources.find((s:any)=>s.id==='yangming-html').liveSupported,false);
    assert.equal(sources.find((s:any)=>s.id==='yangming-html').liveReason,htmlLiveReason);
    assert.ok(!liveCarriers.some(c=>c.id==='yangming-html'));
    const result=await engine.trackLive('yangming-html','FFAU1287557',async()=>{throw Error('must not fetch')});
    assert.equal(result.ok,false);if(!result.ok)assert.equal(result.message,htmlLiveReason);
    const answer=await (await fetch(base+'/api/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:'Статус TEST1234567',sourceId:'thpa',tool:{tool:'track_container',args:{sourceId:'thpa',container:'TEST1234567'}}})})).json();
    assert.match(answer.answer,/Митний відбір проб/);assert.equal(answer.steps.length,2);
  }finally{await app.close();await rm(dir,{recursive:true,force:true});}
});

