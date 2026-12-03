import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Engine} from '../src/engine.ts';
import {startServer} from '../src/server.ts';
import {log,logBuffer} from '../src/log.ts';

test('global reset backs up completed work, drains jobs, clears watches and restores fixture seeds',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'reset-demo-'));
  let release!:()=>void,started!:()=>void;
  const gate=new Promise<void>(r=>{release=r}),entered=new Promise<void>(r=>{started=r});
  const e=new Engine(dir,{async generate(){started();await gate;throw Error('stub stopped');}});
  const app=await startServer(0,e,{async complete(){throw Error('No LLM');}});
  const base='http://127.0.0.1:'+(app.server.address() as any).port;
  const post=(path:string,body={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  try{
    const fixtures=JSON.stringify(e.state.sources.map(s=>s.sample));
    const examples=await readFile(new URL('../fixtures/examples.json',import.meta.url),'utf8');
    const s=e.source('yangming');s.control=false;
    const event={container:s.container,eventType:'TRANSPORT',eventCode:'ARRI',eventTime:'2026-12-01T10:00:00',timeZone:null,classifier:'ACT',location:'Port'};
    s.versions.push({id:'approved',code:`function parse(){return [${JSON.stringify(event)}]}`,reviewer:'test',approvedAt:'2026-12-03',proposalId:'old'});s.activeVersion='approved';
    await e.watch(s.id,s.container);e.format(s.id,2);e.setMonitorInterval(300);
    const job=e.build(e.source('one'));await entered;
    log('info','engine','old-session-marker');
    const responsePromise=post('/api/reset');
    // The reset closes the write gate synchronously before waiting for this job.
    await new Promise<void>(resolve=>{const check=()=>{void fetch(base+'/api/sources').then(async()=>{const response=await post('/api/monitor/settings',{intervalSeconds:300});if(response.status===409)resolve();else setTimeout(check,5);});};check();});
    release();const response=await responsePromise;assert.equal(response.status,200);
    const result=await response.json();assert.equal(result.ok,true);assert.match(result.backup,/^state\.backup-.*\.json$/);
    const backup=JSON.parse(await readFile(join(dir,result.backup),'utf8'));
    assert.equal(backup.sources.find((s:any)=>s.id==='yangming').activeVersion,'approved');
    assert.equal(backup.sources.find((s:any)=>s.id==='yangming').formatVersion,2);
    assert.equal(backup.jobs.find((j:any)=>j.id===job.id).status,'failed');
    assert.equal(e.monitorIntervalSeconds,15);assert.deepEqual(e.state.jobs,[]);assert.deepEqual(e.state.proposals,[]);assert.deepEqual(e.state.audit,[]);assert.deepEqual(e.replay,[]);
    assert.ok(e.state.sources.every(s=>s.health==='unbuilt'&&s.formatVersion===1&&!s.activeVersion&&!s.jobId&&!s.proposalId&&!s.versions.length));
    assert.equal(JSON.stringify(e.state.sources.map(s=>s.sample)),fixtures);
    assert.equal(await readFile(new URL('../fixtures/examples.json',import.meta.url),'utf8'),examples);
    await assert.rejects(e.watch(s.id,s.container),/No approved connector/);
    assert.ok(!logBuffer.some(l=>l.message==='old-session-marker'));
    const again=await (await post('/api/reset')).json();assert.notEqual(again.backup,result.backup);
    assert.equal((await readdir(dir)).filter(f=>f.startsWith('state.backup-')).length,2);
    assert.deepEqual(new Engine(dir).state,e.state);
  }finally{release();await app.close();await rm(dir,{recursive:true,force:true});}
});

