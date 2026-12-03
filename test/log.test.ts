import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {log,logBuffer,logEvents,logRunId,operation} from '../src/log.ts';
import {startServer} from '../src/server.ts';
import {Engine} from '../src/engine.ts';
import {parse} from '../src/sandbox.ts';

test('bounded metadata journal, real sandbox timings, SSE replay/live/resume and cleanup',async()=>{
  for(let i=0;i<1005;i++)log('debug','engine','buffer test',{i});
  assert.equal(logBuffer.length,1000);
  assert.equal(logBuffer[0].detail.i,5);
  const secret=log('info','llm','metadata',{prompt:'private prompt',nested:{apiToken:'private token'},body:'private payload'});
  assert.doesNotMatch(JSON.stringify(secret),/private/);
  const finish=operation('llm','Test operation',{provider:'injected',attempt:2});finish(false);
  assert.equal(logBuffer.at(-1)?.level,'error');assert.equal(typeof logBuffer.at(-1)?.detail.ms,'number');
  await parse('function parse(){return []}','{}','FFAU1287557','test-version');
  assert.equal(logBuffer.at(-1)?.detail.version,'test-version');assert.equal(logBuffer.at(-1)?.detail.events,0);
  await assert.rejects(parse('function parse(){throw Error("private payload")}', '{}','FFAU1287557'));
  assert.equal(logBuffer.at(-1)?.level,'error');assert.doesNotMatch(JSON.stringify(logBuffer.at(-1)),/private payload/);
  const dir=await mkdtemp(join(tmpdir(),'console-test-'));
  const app=await startServer(0,new Engine(dir));
  const base=`http://127.0.0.1:${(app.server.address() as import('node:net').AddressInfo).port}`;
  const listeners=logEvents.listenerCount('line');
  async function connect(last?:string){
    const controller=new AbortController();
    const response=await fetch(base+'/api/logs',{signal:controller.signal,headers:last?{'Last-Event-ID':last}:{}});
    assert.match(response.headers.get('content-type')||'',/text\/event-stream/);
    const reader=response.body!.getReader();let text='';
    return {controller,reader,async until(marker:string){while(!text.includes(marker)){const part=await reader.read();assert.equal(part.done,false);text+=new TextDecoder().decode(part.value);}return text;}};
  }
  try{
    const first=await connect();
    await first.until('test-version');
    const marker=log('info','mcp','live-marker',{tool:'list_sources',args:{}});
    const text=await first.until('live-marker');assert.match(text,new RegExp(`id: ${logRunId}:${marker.id}`));
    first.controller.abort();await first.reader.cancel().catch(()=>{});
    const resumed=await connect(`${logRunId}:${marker.id}`);
    const newer=log('info','engine','after-resume');
    const replay=await resumed.until('after-resume');assert.ok(newer.id>marker.id);assert.doesNotMatch(replay,/live-marker|test-version/);
    resumed.controller.abort();await resumed.reader.cancel().catch(()=>{});
  }finally{
    await app.close();await rm(dir,{recursive:true,force:true});
  }
  assert.equal(logEvents.listenerCount('line'),listeners);
});
