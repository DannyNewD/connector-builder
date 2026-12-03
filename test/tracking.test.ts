import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Engine} from '../src/engine.ts';
import {startServer} from '../src/server.ts';
import {eta,route,delay,history,compare} from '../src/tracking.ts';
import type {Event} from '../src/model.ts';

const first='FFAU1287557',second='YMMU6852573';
const event=(change:Partial<Event>={}):Event=>({container:first,eventType:'TRANSPORT',eventCode:'ARRI',eventTime:'2026-12-02T12:00:00Z',timeZone:'UTC',classifier:'ACT',location:'Port B',...change});

test('derived answers retain evidence and refuse unsupported inferences',()=>{
  const estimated=event({classifier:'EST',eventTime:'2026-12-02T11:00:00Z'}),actual=event();
  assert.equal(eta([estimated]).kind,'estimated');assert.deepEqual(eta([estimated]).event,estimated);
  assert.equal(eta([estimated,actual]).kind,'actual');assert.equal(eta([]).message,'джерело цього не дає');
  assert.equal(eta([actual,event({classifier:'EST',location:'Port C',eventTime:'2026-12-05T00:00:00Z'})]).kind,'estimated');
  assert.equal(eta([event({eventType:'EQUIPMENT'})]).event,null,'equipment arrival is not vessel ETA');
  const depart=event({eventCode:'DEPA',eventTime:'2026-12-01T10:00:00Z',location:'Port A'});
  const disc=event({eventType:'EQUIPMENT',eventCode:'DISC',eventTime:'2026-12-02T12:30:00Z'});
  const load=event({eventType:'EQUIPMENT',eventCode:'LOAD',eventTime:'2026-12-03T12:30:00Z'});
  const trip=route([load,actual,depart,disc]);
  assert.deepEqual(trip.observedOrigin,depart);assert.equal(trip.possibleTransshipments.length,1);
  assert.equal(trip.possibleTransshipments[0].confirmed,false);assert.deepEqual(trip.possibleTransshipments[0].evidence,[disc,load]);
  assert.equal(route([event({location:'UNKNOWN'})]).movements.length,0);
  assert.equal(delay([estimated,actual]).comparisons[0].minutes,60);
  assert.equal(delay([estimated]).comparisons.length,0);
  assert.equal(delay([estimated,actual,actual]).comparisons.length,0,'ambiguous repeated port calls');
  assert.equal(delay([estimated,event({location:'Other'})]).comparisons.length,0);
  assert.equal(delay([estimated,actual].map(e=>({...e,eventTime:e.eventTime.slice(0,-1),timeZone:null}))).comparisons.length,0,'unknown zones are not UTC');
  assert.equal(history([depart,disc,load],{eventType:'EQUIPMENT',from:'2026-12-02',to:'2026-12-02'}).events.length,1);
  const week=history([depart,actual],{pastDays:7},new Date('2026-12-08T10:00:00Z'));
  assert.equal(week.filter.from,'2026-12-02');assert.deepEqual(week.events,[actual]);
  assert.throws(()=>history([],{from:'2026-12-03',to:'2026-12-02'}));
  assert.throws(()=>history([],{pastDays:7,from:'2026-12-02'}));
  const rows=[{container:first,events:[estimated]},{container:second,events:[event({container:second,classifier:'EST'})]}];
  assert.equal(compare(rows).earlier,first);
  assert.equal(compare([{container:first,events:[actual]},rows[1]]).earlier,null,'cannot rank an actual against a forecast');
  assert.equal(compare([rows[0],{container:second,error:'missing'}]).containers[1].error,'missing');
  assert.equal(compare([rows[0],{container:second,events:[event({classifier:'EST',location:'Other'})]}]).earlier,null);
});

test('each richer tool runs through chat with a stubbed provider and real MCP; scoped examples',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'tracking-tools-'));
  const engine=new Engine(dir);
  const events=[event({eventCode:'DEPA',location:'Port A',eventTime:'2026-12-01T12:00:00Z'}),event({classifier:'EST',eventTime:'2026-12-02T11:00:00Z'}),event()];
  engine.trackForChat=async(sourceId,container)=>{
    if(container==='YMMU6591206')throw new Error('No recorded container');
    return {sourceId,version:'test',mode:'recorded',sourceUrl:'https://example.test/record',capturedAt:'2026-12-02T15:16:00Z',events:events.map(e=>({...e,container}))} as any;
  };
  engine.track=engine.trackForChat as typeof engine.track;
  let choice:{tool:string;args:Record<string,unknown>}={tool:'get_eta',args:{sourceId:'yangming',container:first}};
  let summaries=0;
  const app=await startServer(0,engine,{async complete(prompt){
    if(prompt.startsWith('Choose')){assert.ok(prompt.includes(choice.tool));return choice;}
    summaries++;
    const data=JSON.parse(prompt.split('\nDATA: ')[1]);
    assert.equal(data.tool,choice.tool);assert.equal(data.result.isError,undefined);
    return {answer:'Відповідь лише за записом; джерело цього не дає, якщо дані відсутні.'};
  }});
  const base=`http://127.0.0.1:${(app.server.address() as import('node:net').AddressInfo).port}`;
  const post=async(question:string,sourceId='yangming')=>(await fetch(base+'/api/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question,sourceId})})).json();
  try{
    const cases:[string,string,Record<string,unknown>,(data:any)=>void][]=[
      ['get_eta',`Коли прибуде ${first}?`,{},d=>{assert.equal(d.data.kind,'actual');assert.equal(d.data.event.eventCode,'ARRI');assert.equal(d.mode,'recorded');}],
      ['get_route',`Який маршрут ${first}?`,{},d=>assert.equal(d.data.observedOrigin.location,'Port A')],
      ['get_vessel',`На якому судні ${first}?`,{},d=>{assert.equal(d.vessel,null);assert.equal(d.availability,'unknown');assert.notEqual(d.message,'джерело цього не дає');}],
      ['check_delay',`Чи запізнюється ${first}?`,{},d=>assert.equal(d.data.comparisons[0].minutes,60)],
      ['list_events',`Що сталося з ${first} за тиждень?`,{pastDays:7},d=>assert.ok(d.data.filter.from&&d.data.filter.to)],
      ['list_events',`Транспортні події ${first} 2 грудня 2026`,{eventType:'TRANSPORT',from:'2026-12-02',to:'2026-12-02'},d=>assert.equal(d.data.events.length,2)],
      ['compare_containers',`Порівняй ${first} і ${second}`,{containers:[first,second]},d=>{assert.equal(d.containers.length,2);assert.equal(d.earlier,'same');}],
      ['compare_containers',`Порівняй ${first} і YMMU6591206`,{containers:[first,'YMMU6591206']},d=>{assert.equal(d.earlier,null);assert.match(d.containers[1].error,/джерело цього не дає/);}],
      ['watch_container',`Стеж за ${first}`,{},d=>{assert.equal(d.subscription,'demo-memory');assert.match(d.message,/webhook/);assert.equal(d.event,'watch.new_event');}]
    ];
    for(const [tool,question,args,check] of cases){
      choice={tool,args:{sourceId:'yangming',...(tool==='compare_containers'?{}:{container:first}),...args}};
      const result=await post(question);
      assert.deepEqual(result.steps.map((s:any)=>s.tool),['list_sources',tool],question);
      assert.equal(result.steps[1].result.isError,undefined);
      check(JSON.parse(result.steps[1].result.content[0].text));
    }
    assert.equal(summaries,cases.length);
    choice={tool:'get_eta',args:{sourceId:'one',container:first}};
    assert.equal((await post(`Коли прибуде ${first}?`)).steps.length,1,'scope enforced before tool execution');
    choice={tool:'compare_containers',args:{sourceId:'yangming',containers:[first,second]}};
    assert.equal((await post(`Порівняй ${first}`)).steps.length,1,'second container cannot be invented');
    choice={tool:'watch_container',args:{sourceId:'yangming',container:first}};
    assert.equal((await post(`Де ${first}?`)).steps.length,1,'provider cannot subscribe without a watch request');
    choice={tool:'list_events',args:{sourceId:'yangming',container:first,from:'2026-02-31'}};
    assert.equal((await post(`Події ${first}`)).steps[1].result.isError,true,'invalid calendar dates rejected');
    const fixtures=JSON.parse(await readFile(new URL('../fixtures/examples.json',import.meta.url),'utf8'));
    const groups=await (await fetch(base+'/api/chat/examples')).json();
    assert.equal(groups.length,3);
    for(const group of groups){
      assert.equal(group.questions.length,group.sourceId==='thpa'?4:7);
      for(const question of group.questions)for(const number of question.match(/[A-Z]{4}\d{7}/g)??[])
        assert.ok(fixtures.some((f:any)=>f.source===group.sourceId&&f.container===number));
    }
  }finally{await app.close();await rm(dir,{recursive:true,force:true});}
});

test('watch emits one SSE notification for each newly observed event and is idempotent',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'tracking-watch-'));
  const engine=new Engine(dir);
  const app=await startServer(0,engine);
  const source=engine.source('yangming');
  source.control=false;source.formatVersion=1;
  source.versions=[{id:'test',code:'function parse(raw){return JSON.parse(raw)}',reviewer:'test',approvedAt:'2026-12-02',proposalId:'test'}];source.activeVersion='test';
  source.sample.body=JSON.stringify([event()]);
  const controller=new AbortController();let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
  try{
    const watch=await engine.watch('yangming',first);
    assert.equal((await engine.watch('yangming',first)).watchId,watch.watchId);
    await engine.monitor();assert.equal(engine.replay.filter(e=>e.type==='watch.new_event').length,0);
    const port=(app.server.address() as import('node:net').AddressInfo).port;
    const stream=await fetch(`http://127.0.0.1:${port}/api/events`,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)])});
    reader=stream.body!.getReader();
    const added=event({eventCode:'DEPA',eventTime:'2026-12-03T12:00:00Z'});
    source.sample.body=JSON.stringify([event(),added]);
    await engine.monitor();await engine.monitor();
    assert.equal(engine.replay.filter(e=>e.type==='watch.new_event').length,1);
    let text='';const decoder=new TextDecoder();
    while(!text.includes('watch.new_event')){const chunk=await reader.read();assert.equal(chunk.done,false);text+=decoder.decode(chunk.value);}
    const notification=text.split('\n').filter(l=>l.startsWith('data: ')).map(l=>JSON.parse(l.slice(6))).find(e=>e.type==='watch.new_event');
    assert.equal(notification.watchId,watch.watchId);assert.deepEqual(notification.event,added);
    controller.abort();await reader.cancel().catch(()=>{});reader=undefined;
    const restarted=new Engine(dir);await restarted.init();await restarted.monitor();
    assert.equal(restarted.replay.filter(e=>e.type==='watch.new_event').length,0,'watches do not survive restart');
  }finally{controller.abort();await reader?.cancel().catch(()=>{});await app.close();await rm(dir,{recursive:true,force:true});}
});
