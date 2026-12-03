import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Engine} from '../src/engine.ts';
import {fetchCarrier,LookupError} from '../src/sources.ts';
import type {Sample} from '../src/model.ts';

const sample=(body:string):Sample=>({body,url:'https://www.yangming.com/',contentType:'application/json',fetchedAt:'2026-12-02T18:00:00Z'});

test('monitor interval persists across restart and rejects values outside slider choices',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'monitor-settings-'));
  try{
    const e=new Engine(dir);await e.init();await e.reset();assert.equal(e.monitorIntervalSeconds,15);
    e.setMonitorInterval(30);assert.equal(new Engine(dir).monitorIntervalSeconds,30);
    for(const value of [0,4,31,301,NaN,'30'])assert.throws(()=>e.setMonitorInterval(value as number));
    assert.equal(e.monitorIntervalSeconds,30);
  }finally{await rm(dir,{recursive:true,force:true})}
});

test('live lookup uses approved code on a different journey without altering recorded state or starting AI',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'live-lookup-'));
  try{
    const e=new Engine(dir,{async generate(){throw Error('Live lookup must not invoke a provider')}});await e.init();await e.reset();
    let fetched=0;const acquire=async()=>{fetched++;return sample(JSON.stringify([{container:'TEST1234567',eventType:'TRANSPORT',eventCode:'ARRI',eventTime:'2026-12-01T10:00:00',timeZone:null,classifier:'EST',location:'Example port'}]))};
    assert.equal((await e.trackLive('yangming','TEST1234567',acquire)).ok,false);assert.equal(fetched,0);
    const s=e.source('yangming');s.activeVersion='approved';s.versions.push({id:'approved',code:'function parse(raw){return JSON.parse(raw)}',reviewer:'test seed (not human review)',approvedAt:'2026-12-02',proposalId:'seed'});
    const before=JSON.stringify(e.state),result=await e.trackLive('yangming','TEST1234567',acquire);
    assert.equal(result.ok,true);if(result.ok){assert.equal(result.mode,'live');assert.equal(result.events[0].classifier,'EST');assert.equal(result.events[0].shipmentId,null)}
    assert.equal(JSON.stringify(e.state),before);assert.equal(fetched,1);
    const mismatch=await e.trackLive('yangming','DIFF1234567',acquire);assert.equal(mismatch.ok,false);if(!mismatch.ok)assert.equal(mismatch.code,'parser_incompatible');
    const blocked=await e.trackLive('yangming','TEST1234567',async()=>{throw Error('Source HTTP 403; private error details')});
    assert.equal(blocked.ok,false);if(!blocked.ok){assert.equal(blocked.code,'blocked');assert(!blocked.message.includes('private error'))}
    const empty=await e.trackLive('yangming','TEST1234567',async()=>sample('[]'));assert.equal(empty.ok,false);if(!empty.ok)assert.equal(empty.code,'not_found');
  }finally{await rm(dir,{recursive:true,force:true})}
});

test('carrier lookup uses entered numbers and discovers ONE booking instead of reusing the example booking',async()=>{
  const requests:{url:string;post?:{body:string;contentType:string}}[]=[];
  await fetchCarrier('one','TEST1234567',async(url,post)=>{requests.push({url,post});return sample(requests.length===1?JSON.stringify({data:[{containerNo:'OTHER1234567',bookingNo:'wrong'},{containerNo:'TEST1234567',bookingNo:'new-booking'}]}):'{"data":[]}')});
  assert.equal(JSON.parse(requests[0].post!.body).filters.search_text,'TEST1234567');
  assert.equal(new URL(requests[1].url).searchParams.get('booking_no'),'new-booking');assert.equal(new URL(requests[1].url).searchParams.get('container_no'),'TEST1234567');
  await assert.rejects(fetchCarrier('one','TEST1234567',async()=>sample('{"data":[]}')),e=>e instanceof LookupError&&e.code==='not_found');
  await fetchCarrier('yangming','TEST1234567',async url=>{assert.equal(new URL(url).searchParams.get('paramTrackNo'),'TEST1234567');return sample('{"containerList":[{}]}')});
  await fetchCarrier('thpa','TEST1234567',async(url,post)=>{assert.equal(new URL(url).hostname,'webportal.thpa.gr');assert.equal(new URLSearchParams(post!.body).get('report_multiple_container[containerno]'),'TEST1234567');return sample('<html></html>')});
});
