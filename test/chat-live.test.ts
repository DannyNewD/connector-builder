import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Engine} from '../src/engine.ts';
import {vessel,route} from '../src/tracking.ts';
import {detailAvailability,fixture,oracle} from '../src/sources.ts';
import type {Event} from '../src/model.ts';

test('chat live cache deduplicates, invalidates on approval and only falls back to matching record',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'chat-live-'));
  try{
    const e=new Engine(dir);await e.init();const source=e.source('one');source.versions=[{id:'old',code:'',reviewer:'test',approvedAt:'test',proposalId:'test'},{id:'new',code:'',reviewer:'test',approvedAt:'test',proposalId:'test'}];source.activeVersion='old';let calls=0;
    e.trackLive=async(id,container)=>{calls++;return {ok:true,sourceId:id,container,version:'v',mode:'live',sourceUrl:'https://example.com',capturedAt:'2026-12-03T00:00:00Z',fetchedAt:'2026-12-03T00:00:00Z',availability:{vessel:'absent',portRole:'absent'},events:[]};};
    const a=await Promise.all([e.trackForChat('one','ONEU1726463'),e.trackForChat('one','ONEU1726463')]);
    assert.equal(calls,1);assert.equal(a[0].mode,'live');
    assert.equal((await e.trackForChat('one','ONEU1726463') as any).cached,true);
    e.source('one').activeVersion='new';await e.trackForChat('one','ONEU1726463');assert.equal(calls,2);
    e.trackLive=async()=>({ok:false,sourceId:'one',code:'blocked',message:'blocked'});
    e.track=async(id,container)=>({sourceId:id,version:'old',mode:'recorded',sourceUrl:'https://example.com',capturedAt:'old',fetchedAt:'old',availability:{vessel:'unknown',portRole:'unknown'},events:[]});
    await assert.rejects(e.trackForChat('one','ONEU5808488'),/blocked/);
    const fallback=await e.trackForChat('one','BMOU1468641');assert.equal(fallback.mode,'recorded');assert.equal((fallback as any).fallbackReason,'blocked');
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('vessel evidence is historical and legacy omissions differ from source absence',async()=>{
  const e:Event={container:'BMOU1468641',eventType:'EQUIPMENT',eventCode:'LOAD',eventTime:'2026-10-09T19:41:00',timeZone:null,classifier:'ACT',location:'CAI MEP',vessel:'ACX PEARL',voyage:'0292N',portRole:'POL'};
  assert.equal(vessel([e]).vessel,'ACX PEARL');assert.equal(route([e]).ports[0].role,'POL');
  for(const id of ['one','yangming'])assert.equal(detailAvailability(id,(await fixture(id)).body).vessel,'present');
  assert.equal(vessel([],{vessel:'present'}).availability,'present');
  assert.notEqual(vessel([],{vessel:'present'}).message,'джерело цього не дає');
  assert.equal(vessel([],{vessel:'absent'}).message,'джерело цього не дає');
  assert.throws(()=>oracle('one',[],true),/Missing vessel/);
});
