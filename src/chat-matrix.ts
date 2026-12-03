// Explicit integration run: real Codex, public live lookups, isolated copy of user state.
import assert from 'node:assert/strict';
import {mkdtemp,copyFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Engine} from './engine.ts';
import {CliProvider} from './provider.ts';
import {startServer} from './server.ts';
import {chatExamples} from './chat-examples.ts';

const dir=await mkdtemp(join(tmpdir(),'connector-chat-matrix-'));
let app:Awaited<ReturnType<typeof startServer>>|undefined;
try{
  await copyFile('data/state.json',join(dir,'state.json'));
  const engine=new Engine(dir,new CliProvider('codex'));await engine.init();
  for(const s of engine.state.sources)s.autoBlocked=true;
  engine.setMonitorInterval(300);
  for(const id of ['yangming','one','thpa']){
    const s=engine.source(id);s.formatVersion=1;
    if(s.proposalId)engine.reject(s.proposalId,'isolated integration test');
    const job=engine.build(s);await engine.queue;
    assert.equal(job.status,'succeeded',JSON.stringify(job));
    await engine.approve(job.proposalId!,'automated integration test (not human review)');
    console.log('REBUILT',id);
  }
  app=await startServer(14347,engine,new CliProvider('codex'));
  const examples=JSON.parse(await readFile(new URL('../fixtures/examples.json',import.meta.url),'utf8'));
  for(const e of examples){
    const row=await engine.trackForChat(e.source,e.container);
    assert.equal(row.mode,'live',`${e.source} ${e.container}: recorded fallback is not a live pass`);
    assert.ok(row.events.length);console.log('LIVE',e.source,e.container,row.events.length);
  }
  let count=0;
  for(const group of await chatExamples()){
    for(let question of group.questions){
      // Reproduce reported failure, not only the saved fixture's container.
      if(group.sourceId==='yangming'&&question.startsWith('На якому'))question='На якому судні YMMU6967090?';
      if(group.sourceId==='one'&&question.startsWith('На якому'))question='На якому судні ONEU1726463?';
      const expected=/^(Де|Який стан)/.test(question)?'track_container':question.startsWith('Коли')?'get_eta':question.startsWith('Який')?'get_route':question.startsWith('На якому')?'get_vessel':question.startsWith('Що')?'list_events':question.startsWith('Порівняй')?'compare_containers':'watch_container';
      const response=await fetch('http://127.0.0.1:14347/api/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question,sourceId:group.sourceId,provider:'codex'})});
      const answer=await response.json();
      assert.equal(response.status,200);assert.equal(answer.steps.at(-1)?.tool,expected,JSON.stringify(answer));
      const result=answer.steps.at(-1).result;assert.ok(!result.isError,JSON.stringify(answer));
      const data=JSON.parse(result.content[0].text);
      if(expected==='get_vessel'){assert.ok(data.vessel&&data.voyage,JSON.stringify(data));assert.ok(answer.answer.includes(data.vessel),answer.answer);}
      if(expected==='compare_containers')assert.ok(data.containers.every((c:any)=>!c.error&&c.mode==='live'));
      if(!['watch_container','compare_containers'].includes(expected))assert.equal(data.mode,'live');
      assert.ok(answer.answer.length>20&&!/Не вдалося завершити|MCP не зміг/.test(answer.answer),JSON.stringify(answer));
      console.log('QUESTION PASS',++count,group.sourceId,expected,question,answer.answer);
    }
  }
  assert.equal(count,18);console.log('MATRIX PASS: 20 live containers, 18 real Codex questions');
}finally{
  await app?.close();await rm(dir,{recursive:true,force:true});
}
