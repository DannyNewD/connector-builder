import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,mkdirSync,rmSync,chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {providerInfo,CliProvider} from '../src/provider.ts';
import {Engine} from '../src/engine.ts';
import {startServer} from '../src/server.ts';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';

test('provider detection prefers Codex, falls back to Claude, honors overrides and keeps MCP usable without CLI',async()=>{
  const saved={PATH:process.env.PATH,LLM_COMMAND:process.env.LLM_COMMAND,LLM_PROVIDER:process.env.LLM_PROVIDER};
  const dir=mkdtempSync(join(tmpdir(),'connector-provider-'));
  const install=(name:string)=>{
    const file=join(dir,process.platform==='win32'?name+'.exe':name);
    writeFileSync(file,'');chmodSync(file,0o755);return file;
  };
  let app:Awaited<ReturnType<typeof startServer>>|undefined;
  const client=new Client({name:'setup-test',version:'1.0.0'});
  try{
    process.env.PATH=dir;delete process.env.LLM_COMMAND;delete process.env.LLM_PROVIDER;
    assert.deepEqual(providerInfo(),{provider:'none',available:false,label:'встановіть Codex або Claude CLI'});
    await assert.rejects(new CliProvider().complete('unused'),/встановіть Codex або Claude CLI/);
    app=await startServer(0,new Engine(join(dir,'state')));
    const base='http://127.0.0.1:'+(app.server.address() as any).port;
    assert.equal((await fetch(base+'/')).status,200);
    assert.equal((await (await fetch(base+'/api/provider')).json()).available,false);
    assert.equal((await (await fetch(base+'/api/sources')).json()).length,4);
    await client.connect(new StreamableHTTPClientTransport(new URL(base+'/mcp')));
    assert.equal((await client.listTools()).tools.length,10);
    assert.equal((await client.callTool({name:'list_sources',arguments:{}})).isError,undefined);
    const claude=install('claude');assert.equal(providerInfo().provider,'claude');
    const codex=install('codex');assert.equal(providerInfo().provider,'codex');
    process.env.LLM_PROVIDER='claude';assert.equal(providerInfo().provider,'claude');
    process.env.LLM_COMMAND='custom-command';assert.equal(providerInfo().provider,'custom');
    delete process.env.LLM_COMMAND;delete process.env.LLM_PROVIDER;rmSync(codex);rmSync(claude);
    if(process.platform==='win32'){
      const npmDir=join(dir,'node_modules','@anthropic-ai','claude-code');mkdirSync(npmDir,{recursive:true});writeFileSync(join(npmDir,'cli.js'),'');
      assert.equal(providerInfo().provider,'claude','Windows npm CLI shim resolves to JS entrypoint');
    }
  }finally{
    await client.close();await app?.close();
    for(const [key,value] of Object.entries(saved))if(value===undefined)delete process.env[key];else process.env[key]=value;
    rmSync(dir,{recursive:true,force:true});
  }
});
