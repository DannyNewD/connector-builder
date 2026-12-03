import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {Engine} from './engine.ts';
import {startServer} from './server.ts';
import {seedSources} from './sources.ts';
const dir=await mkdtemp(join(tmpdir(),'connector-demo-'));
const port=Number(process.env.DEMO_PORT||14317),base=`http://127.0.0.1:${port}`;
const app=await startServer(port,new Engine(dir));
const client=new Client({name:'connector-e2e',version:'1.0.0'});
app.engine.events.on('stage',e=>console.log(e.type,e.sourceId||'',e.attempt||'',e.error||''));
async function post(path:string,body:unknown){const r=await fetch(base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const d=await r.json();assert.ok(r.ok,JSON.stringify(d));return d;}
async function review(id:string){await app.engine.queue;const s=app.engine.source(id);assert.ok(s.proposalId,s.lastError);const p=app.engine.proposal(s.proposalId);console.log('DIFF',p.diff);assert.equal(p.validation.passed,true);await post(`proposals/${p.id}/approve`,{reviewer:'automated integration test (not human review)'});}
try{
  await client.connect(new StreamableHTTPClientTransport(new URL(base+'/mcp')));
  assert.equal((await client.listTools()).tools.length,3);
  for(const id of (process.argv.slice(2).length?process.argv.slice(2):seedSources.map(s=>s.id))){
    const {container}=app.engine.source(id);
    await post('build',{sourceId:id});await review(id);
    let tracked=await client.callTool({name:'track_container',arguments:{sourceId:id,container}});assert.ok(!tracked.isError);console.log('MCP before',JSON.stringify(tracked));
    const old=app.engine.source(id).activeVersion;
    await post(`sources/${id}/format`,{version:2});await post('monitor',{});
    tracked=await client.callTool({name:'track_container',arguments:{sourceId:id,container}});assert.equal(tracked.isError,true,'Broken active parser must not return success');
    await review(id);assert.notEqual(app.engine.source(id).activeVersion,old);
    tracked=await client.callTool({name:'track_container',arguments:{sourceId:id,container}});assert.ok(!tracked.isError);console.log('MCP after',JSON.stringify(tracked));
    await post(`sources/${id}/format`,{version:1});await post(`connectors/${id}/rollback`,{version:old,reviewer:'automated integration test'});
  }
  console.log('PASS: live LLM build + MCP + detected mutation + live LLM repair + approval API + rollback for requested sources.');
}finally{await client.close();await app.close();await rm(dir,{recursive:true,force:true});}
