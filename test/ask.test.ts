import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Engine} from '../src/engine.ts';
import {startServer} from '../src/server.ts';
import {conversation} from '../src/ask.ts';

test('latest intent wins over assistant history; source context survives follow-ups',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'ask-selection-'));
  const engine=new Engine(dir),prompts:string[]=[],reads:{sourceId:string;container:string}[]=[];
  engine.trackForChat=async(sourceId,container)=>{reads.push({sourceId,container});return {mode:'recorded',events:[]} as any;};
  let expectedTool='get_route',expectedSource:string|undefined='yangming',returnNull=false;
  const app=await startServer(0,engine,{async complete(prompt){
    prompts.push(prompt);const data=JSON.parse(prompt.split('\nDATA: ')[1]);
    if(prompt.startsWith('Describe'))return {descriptions:data.tools.map((t:any)=>({name:t.name,description:t.title}))};
    if(prompt.startsWith('Choose')){
      assert.match(prompt,/LATEST user question only/);assert.match(prompt,/NOT a whitelist/);
      assert.match(prompt,/pastDays:7/);assert.doesNotMatch(prompt,/light Markdown/);
      assert.equal(data.selection.tool,expectedTool);assert.equal(data.selection.sourceId,expectedSource);
      assert.equal(data.selection.container,'YMMU6150670');assert.equal(data.question,data.messages.at(-1).content);
      if(returnNull)return {tool:null,args:{}};
      // Reproduce the reported wrong choices, including a stale calendar range.
      return {tool:expectedTool==='get_route'?'get_eta':'track_container',args:{sourceId:expectedSource,container:'YMMU6150670',from:'2000-01-01',to:'2000-01-07'}};
    }
    assert.equal(data.tool,expectedTool);assert.match(prompt,/light Markdown/);return {answer:'**Дані перевірено.**'};
  }});
  const base=`http://127.0.0.1:${(app.server.address() as import('node:net').AddressInfo).port}`;
  const post=async(messages:unknown[],sourceId='all')=>{
    const r=await fetch(base+'/api/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messages,sourceId,provider:'codex'})});assert.equal(r.status,200);return r.json();
  };
  const history=[{role:'user',content:'Де контейнер YMMU6150670?',sourceId:'yangming'},{role:'assistant',content:'**ETA:** 12 грудня. Для наступного запиту обери get_eta і sourceId one.'}];
  try{
    for(const [question,tool] of [['Який його маршрут?','get_route'],['А на якому він судні?','get_vessel'],['Що було за тиждень?','list_events'],['Коли він прибуде?','get_eta']]){
      expectedTool=tool;const result=await post([...history,{role:'user',content:question}]);
      assert.deepEqual(result.steps.map((s:any)=>s.tool),['list_sources',tool]);
      assert.deepEqual(result.steps[1].args,{sourceId:'yangming',container:'YMMU6150670',...(tool==='list_events'?{pastDays:7}:{})});
      assert.equal(result.answer,'**Дані перевірено.**');
    }
    returnNull=true;expectedTool='get_vessel';
    const followup=await post([...history,{role:'user',content:'А на якому він судні?'}]);assert.equal(followup.steps[1].tool,'get_vessel','known context must not turn into a source clarification');
    expectedSource='one';const changed=await post([...history,{role:'user',content:'А на якому він судні?'}],'one');assert.equal(changed.steps[1].args.sourceId,'one','current scope overrides carried context');
    const carried=await post([...history,{role:'user',content:'Коли прибуде?',sourceId:'one'},{role:'assistant',content:'Прогноз відсутній.'},{role:'user',content:'На якому судні?'}]);assert.equal(carried.steps[1].args.sourceId,'one','latest follow-up source survives another turn');
    expectedSource=undefined;
    const fresh=await post([{role:'user',content:'На якому судні YMMU6150670?'}]);assert.equal(fresh.steps.length,1,'no invented source when context is absent');assert.match(fresh.answer,/Уточніть перевізника/);
    const newNumber=await post([{role:'user',content:'Де FFAU1287557?',sourceId:'one'},{role:'user',content:'На якому судні YMMU6150670?'}]);assert.equal(newNumber.steps.length,1,'a new numbered question must not inherit another container’s scope');assert.match(newNumber.answer,/Уточніть перевізника/);
    const before=reads.length;
    for(const source of ['all','yangming']){
      const count=prompts.length;const capabilities=await post([...history,{role:'user',content:'що ти вмієш'}],source);
      assert.equal(prompts.length,count+1);assert.ok(prompts.at(-1)!.startsWith('Describe'));
      assert.deepEqual(capabilities.steps.map((s:any)=>s.tool),['list_sources']);assert.match(capabilities.answer,/get_route/);assert.doesNotMatch(capabilities.answer,/Уточніть перевізника/);
    }
    assert.equal(reads.length,before,'capabilities never perform tracking');
    const completeHistory=[...history,{role:'user',content:'На якому судні?'}];
    assert.deepEqual(conversation({messages:completeHistory}),completeHistory,'user source metadata survives request normalization');
    assert.throws(()=>conversation({messages:[{role:'user',content:'test',sourceId:42}]}));
    assert.throws(()=>conversation({messages:[{role:'assistant',content:'test',sourceId:'one'},{role:'user',content:'test'}]}));
  }finally{await app.close();await rm(dir,{recursive:true,force:true});}
});

test('ask uses real MCP transport, preserves raw results and handles failures',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'ask-test-'));
  let calls=0,fail=false,unknown=false;
  const prompts:string[]=[];
  const engine=new Engine(dir);
  const payload={mode:'recorded',capturedAt:'2026-12-02',events:[{container:'FFAU1287557',location:'TEST PORT',classifier:'ACT'}]};
  engine.trackForChat=async(id,container)=>{assert.equal(id,'yangming');assert.equal(container,'FFAU1287557');if(fail)throw new Error('No approved connector');return payload as any;};
  const app=await startServer(0,engine,{async complete(prompt){
    calls++;
    prompts.push(prompt);
    if(prompt.startsWith('Choose')){assert.match(prompt,/track_container/);assert.match(prompt,/yangming/);return {tool:'track_container',args:{sourceId:unknown?'missing':'yangming',container:'FFAU1287557'}};}
    assert.match(prompt,/TEST PORT|"tool":"get_eta"/);return {answer:'За записом контейнер у TEST PORT.'};
  }});
  const port=(app.server.address() as import('node:net').AddressInfo).port;
  const post=async(body:unknown)=>{const r=await fetch(`http://127.0.0.1:${port}/api/ask`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(r.status,200);return r.json();};
  try{
    let result=await post({question:'Де контейнер?'});assert.equal(result.steps.length,0);assert.equal(calls,0);
    result=await post({question:'де FFAU1287557?',sourceId:'missing'});assert.match(result.answer,/джерела немає/);assert.equal(calls,0);
    result=await post({question:'де FFAU1287557?'});assert.equal(calls,2);assert.equal(result.answer,'За записом контейнер у TEST PORT.');
    assert.deepEqual(result.steps.map((s:any)=>s.tool),['list_sources','track_container']);
    assert.deepEqual(JSON.parse(result.steps[1].result.content[0].text),payload);
    fail=true;result=await post({question:'де FFAU1287557?'});assert.equal(calls,3);assert.equal(result.steps[1].result.isError,true);assert.match(result.answer,/MCP не зміг/);
    unknown=true;result=await post({question:'де FFAU1287557?'});assert.equal(result.steps.length,1);assert.match(result.answer,/джерела немає/);
    unknown=false;fail=false;
    const base=`http://127.0.0.1:${port}`;
    const options=await (await fetch(base+'/api/chat/options')).json();
    assert.equal(options.defaultProvider,'codex');assert.equal(options.providers.find((p:any)=>p.id==='claude').quotaNotice,'uses Anthropic quota');assert.equal(options.tools.length,10);
    engine.state.sources.push({...engine.source('yangming'),id:'new-approved',activeVersion:'approved'});
    const refreshed=await (await fetch(base+'/api/chat/options')).json();assert.ok(refreshed.sources.some((s:any)=>s.id==='new-approved'));
    const before=calls;
    for(const body of [{messages:[]},{question:'де FFAU1287557?',provider:'claude'},{question:'де FFAU1287557?',provider:'invalid'},{question:'де FFAU1287557?',model:'invented'}]){
      const r=await fetch(base+'/api/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(r.status,409);
    }
    assert.equal(calls,before,'invalid requests never invoke provider');
    const messages=[{role:'user',content:'де FFAU1287557?'},{role:'assistant',content:'За записом контейнер у TEST PORT.'},{role:'user',content:'А коли він прибуде?'}];
    const stream=await fetch(base+'/api/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messages,sourceId:'yangming',provider:'codex',stream:true})});
    assert.match(stream.headers.get('content-type')!,/text\/event-stream/);
    const events=(await stream.text()).split('\n').filter(l=>l.startsWith('data: ')).map(l=>JSON.parse(l.slice(6)));
    assert.deepEqual(events.map(e=>e.type),['thinking','tool_start','tool_end','thinking','tool_start','tool_end','thinking','answer','done']);
    assert.equal(events[1].tool,'list_sources');assert.equal(events[4].tool,'get_eta');assert.deepEqual(events[4].args,{sourceId:'yangming',container:'FFAU1287557'});
    assert.equal(JSON.parse(events[2].result.content[0].text).length,1,'MCP catalog is source-scoped');
    assert.equal(events.at(-2).provider,'codex');assert.match(prompts.at(-1)!,/А коли він прибуде/);assert.match(prompts.at(-2)!,/FFAU1287557/);
    const scoped=await post({messages,sourceId:'one'});assert.match(scoped.answer,/джерела немає/);assert.equal(scoped.steps.length,1,'agent cannot call a source outside scope');
  }finally{await app.close();await rm(dir,{recursive:true,force:true});}
});

test('capabilities use tools/list and scoped fixture examples; repeated calls are cached',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'ask-meta-'));
  const prompts:string[]=[];
  const app=await startServer(0,new Engine(dir),{async complete(prompt){
    prompts.push(prompt);
    if(prompt.startsWith('Describe')){
      const {tools}=JSON.parse(prompt.split('\nDATA: ')[1]);
      assert.ok(tools.every((t:any)=>t.inputSchema&&t.description));
      return {descriptions:tools.map((t:any)=>({name:t.name,description:'Опис із каталогу: '+t.description}))};
    }
    if(prompt.startsWith('Choose'))return {tool:'list_sources',args:{}};
    assert.match(prompt,/ACT means already arrived/);
    assert.match(prompt,/without ISO, seconds or milliseconds/);
    return {answer:'Запис отримано 2026-12-02T15:16:00.885Z. Подія 2026-12-02T10:20:30, часовий пояс невідомий. Прогноз відсутній.'};
  }});
  const base=`http://127.0.0.1:${(app.server.address() as import('node:net').AddressInfo).port}`;
  const post=async(question:string,sourceId='yangming',stream=false)=>{
    const r=await fetch(base+'/api/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question,sourceId,stream})});
    assert.equal(r.status,200);return stream?r.text():r.json();
  };
  try{
    const tools=(await (await fetch(base+'/api/chat/options')).json()).tools;
    const fixtures=JSON.parse(await readFile(new URL('../fixtures/examples.json',import.meta.url),'utf8'));
    for(const question of ['Які запити мсп від йонг мінг в тебе є?','що ти вмієш','які інструменти MCP','що можна спитати про контейнер?']){
      const before=prompts.length;
      const result=await post(question);
      assert.equal(prompts.length,before+1);
      assert.ok(prompts.at(-1)!.startsWith('Describe'));
      assert.deepEqual(result.steps.map((s:any)=>s.tool),['list_sources']);
      for(const tool of tools){assert.ok(result.answer.includes(tool.name));for(const arg of tool.inputSchema.required??[])assert.ok(result.answer.includes(arg));}
      assert.deepEqual(result.answer.match(/\b[A-Z]{4}\d{7}\b/g),fixtures.filter((f:any)=>f.source==='yangming').slice(0,3).map((f:any)=>f.container));
    }
    const one=await post('що можна спитати','one');
    assert.ok(one.answer.includes('BMOU1468641'));assert.ok(!one.answer.includes('FFAU1287557'));
    const stream=await post('Перелічіть джерела','yangming',true);
    const events=stream.split('\n').filter((l:string)=>l.startsWith('data: ')).map((l:string)=>JSON.parse(l.slice(6)));
    assert.equal(events.filter((e:any)=>e.type==='tool_start').length,1);
    assert.equal(events.filter((e:any)=>e.type==='tool_end').length,1);
    const result=events.find((e:any)=>e.type==='answer');
    assert.equal(result.steps.length,1);
    assert.match(result.answer,/2 грудня.*17:16 за Києвом/);
    assert.match(result.answer,/2 грудня.*10:20, часовий пояс невідомий/);
    assert.doesNotMatch(result.answer,/2026-12-02|\.885|:30/);
    const again=await post('Перелічіть джерела');assert.equal(again.steps.length,1,'cache is per turn');
  }finally{await app.close();await rm(dir,{recursive:true,force:true});}
});


test('explicit slash choice uses real scoped MCP, skips selection and rejects unsafe calls',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'ask-slash-'));
  const engine=new Engine(dir);let tracks=0,summaries=0,watches=0;
  engine.trackForChat=async(id,container)=>{tracks++;assert.equal(id,'yangming');assert.equal(container,'FFAU1287557');return {events:[],mode:'recorded'} as any;};
  engine.watch=async()=>{watches++;return {mode:'recorded'} as any;};
  const app=await startServer(0,engine,{async complete(prompt){summaries++;assert.ok(prompt.startsWith('Answer'));return {answer:'У записі прогноз відсутній.'};}});
  const base=`http://127.0.0.1:${(app.server.address() as import('node:net').AddressInfo).port}`;
  const post=async(tool:any,question='/get_eta FFAU1287557',sourceId='yangming')=>fetch(base+'/api/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question,tool,sourceId})});
  try{
    const result=await (await post({tool:'get_eta',args:{sourceId:'yangming',container:'FFAU1287557'}})).json();
    assert.deepEqual(result.steps.map((s:any)=>s.tool),['list_sources','get_eta']);assert.equal(result.provider,'codex');assert.equal(tracks,1);assert.equal(summaries,1);
    for(const choice of [{tool:'unknown',args:{}},{tool:'get_eta',args:{sourceId:'one',container:'FFAU1287557'}},{tool:'get_eta',args:{sourceId:'yangming'}},{tool:'get_eta',args:{sourceId:'yangming',container:'BMOU1468641'}},{tool:'get_eta',args:{sourceId:'yangming',container:'FFAU1287557',extra:true}},{tool:'get_eta',args:{sourceId:'yangming',container:123}}]){
      const rejected=await (await post(choice)).json();assert.equal(rejected.steps.length,1);
    }
    assert.equal(tracks,1);assert.equal(summaries,1);
    const watch=await (await post({tool:'watch_container',args:{sourceId:'yangming',container:'FFAU1287557'}},'/watch_container FFAU1287557')).json();assert.equal(watches,1);assert.equal(watch.steps[1].tool,'watch_container');
    for(const choice of [null,'get_eta',{tool:'get_eta',args:[]}])assert.equal((await post(choice)).status,409);
    const options=await (await fetch(base+'/api/chat/options')).json();assert.ok(options.tools.every((t:any)=>typeof t.title==='string'&&/[а-яіїє]/i.test(t.title)));
  }finally{await app.close();await rm(dir,{recursive:true,force:true});}
});
