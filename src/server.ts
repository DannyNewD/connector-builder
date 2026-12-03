import {log,logBuffer,logEvents,logRunId} from './log.ts';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {Engine,monitorIntervals} from './engine.ts';
import {liveCarriers} from './sources.ts';
import {providerInfo,CliProvider} from './provider.ts';
import type {AskProvider} from './provider.ts';
import {ask,conversation,chatCatalog,requestedTool} from './ask.ts';
import {chatExamples} from './chat-examples.ts';
import {mcp} from './mcp.ts';
export async function startServer(port=Number(process.env.PORT||4317),engine=new Engine(),askProvider?:AskProvider){
  await engine.init();
  let resetting=false,monitoring=Promise.resolve(),monitoringActive=false;
  const writes=new Set<Promise<void>>();
  const streams=new Set<import('node:http').ServerResponse>();
  const server=createServer(async(req,res)=>{
    const url=new URL(req.url||'/',`http://127.0.0.1:${port}`),path=url.pathname;
    const requestId=log('debug','http','Request started',{method:req.method,path}).id,started=performance.now();
    res.once('finish',()=>log(res.statusCode>=500?'error':res.statusCode>=400?'warn':'info','http','Request completed',{requestId,method:req.method,path,status:res.statusCode,ms:Math.round(performance.now()-started)}));
    res.once('close',()=>{if(!res.writableFinished)log('warn','http','Request disconnected',{requestId,method:req.method,path,ms:Math.round(performance.now()-started)});});
    const send=(status:number,data:unknown)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
    // Same-origin local control API; prevents arbitrary websites triggering CLI jobs.
    if(req.headers.origin&&!['http://127.0.0.1:'+port,'http://localhost:'+port].includes(req.headers.origin)){send(403,{error:'Origin rejected'});return;}
    if(req.headers.host&&!['127.0.0.1:'+port,'localhost:'+port].includes(req.headers.host)){send(403,{error:'Host rejected'});return;}
    if(resetting&&req.method==='POST'){send(409,{error:'Демо скидається. Дочекайтеся завершення.'});return;}
    let releaseWrite:(()=>void)|undefined;
    if(req.method==='POST'&&path!=='/api/reset'){let finish!:()=>void;const done=new Promise<void>(r=>{finish=r});writes.add(done);releaseWrite=()=>{writes.delete(done);finish()};}
    try{
      let body:any={};if(req.method==='POST'){
        if(!req.headers['content-type']?.includes('application/json')){send(415,{error:'JSON required'});return;}
        let text='';for await(const chunk of req){text+=chunk;if(text.length>500000)throw new Error('Request too large');}body=JSON.parse(text||'{}');
      }
      if(req.method==='POST'&&path==='/api/reset'){
        if(resetting)throw new Error('Reset already running');
        resetting=true;clearInterval(monitor);
        try{
          await Promise.all([...writes]);await monitoring;
          const result=await engine.reset();
          logBuffer.length=0;
          for(const stream of streams)stream.write('event: reset\ndata: {}\n\n');
          send(200,result);
        }finally{resetting=false;resetMonitor();}
        return;
      }
      if(path==='/mcp'){
        if(req.method!=='POST'){res.writeHead(405);res.end();return;}
        const scope=url.searchParams.get('sourceId');
        const backend={sources:()=>engine.sources().filter(s=>!scope||s.id===scope),track:(id:string,container:string)=>{if(scope&&id!==scope)throw new Error('Source outside scope');return engine.trackForChat(id,container);},watch:(id:string,container:string)=>{if(scope&&id!==scope)throw new Error('Source outside scope');return engine.watch(id,container);}};
        const service=mcp(backend),transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
        res.on('close',()=>{void transport.close();void service.close();});await service.connect(transport);await transport.handleRequest(req,res,body);return;
      }
      if(req.method==='GET'&&path==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(await readFile(new URL('./index.html',import.meta.url)));return;}
      if(req.method==='GET'&&(path==='/guide'||path==='/guide/')){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(await readFile(new URL('./guide.html',import.meta.url)));return;}
      if(req.method==='GET'&&path==='/api/logs'){
        res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache','Connection':'keep-alive'});streams.add(res);
        res.write(`event: session\ndata: ${JSON.stringify({runId:logRunId})}\n\n`);
        const pending:string[]=[];let waiting=false;
        const flush=()=>{waiting=false;while(pending.length&&!res.destroyed){if(!res.write(pending.shift()!)){waiting=true;res.once('drain',flush);return;}}};
        const write=(line:import('./log.ts').LogLine)=>{if(res.destroyed)return;pending.push(`id: ${logRunId}:${line.id}\nevent: log\ndata: ${JSON.stringify(line)}\n\n`);if(pending.length>1000){res.destroy();return;}if(!waiting)flush();};
        const [run,last]=(String(req.headers['last-event-id']||'')).split(':');
        const after=run===logRunId?Number(last)||0:0;
        for(const line of logBuffer)if(line.id>after)write(line);
        logEvents.on('line',write);const heartbeat=setInterval(()=>res.write(': heartbeat\n\n'),15000);
        res.on('close',()=>{clearInterval(heartbeat);logEvents.off('line',write);streams.delete(res);});return;
      }
      if(req.method==='GET'&&path==='/api/events'){
        res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive'});streams.add(res);
        const write=(e:any)=>res.write(`id: ${e.id}\nevent: stage\ndata: ${JSON.stringify(e)}\n\n`);
        const after=Number(req.headers['last-event-id']||url.searchParams.get('after')||0);for(const e of engine.replay)if(e.id>after)write(e);
        engine.events.on('stage',write);const heartbeat=setInterval(()=>res.write(': heartbeat\n\n'),15000);
        req.on('close',()=>{clearInterval(heartbeat);engine.events.off('stage',write);streams.delete(res);});return;
      }
      if(req.method==='GET'&&path==='/api/runtime'){send(200,{pid:process.pid,token:process.env.SERVER_TOKEN||null});return;}
      if(req.method==='GET'&&path==='/api/provider'){send(200,providerInfo());return;}
      if(req.method==='GET'&&path==='/api/examples'){send(200,JSON.parse(await readFile(new URL('../fixtures/examples.json',import.meta.url),'utf8')));return;}
      if(req.method==='GET'&&path==='/api/chat/examples'){send(200,await chatExamples());return;}
      if(req.method==='GET'&&path==='/api/chat/options'){
        send(200,{defaultProvider:askProvider?'codex':providerInfo().provider,providers:[{id:'codex',label:'ChatGPT / Codex CLI',optIn:false,models:[{id:'default',label:'CLI default'}]},{id:'claude',label:'Claude CLI',optIn:true,quotaNotice:'uses Anthropic quota',models:[{id:'default',label:'CLI default'}]},...(process.env.LLM_COMMAND?[{id:'custom',label:'Configured custom CLI',optIn:true,models:[{id:'default',label:'CLI default'}]}]:[])],tools:await chatCatalog(new URL(`http://127.0.0.1:${port}/mcp`)),sources:engine.sources(),defaultSourceId:'all'});return;
      }
      if(req.method==='POST'&&path==='/api/ask'){
        const messages=conversation(body),selected=body.provider??(askProvider?'codex':providerInfo().provider),tool=requestedTool(body.tool);
        if(selected==='none')throw new Error('встановіть Codex або Claude CLI');
        if(!['codex','claude',...(process.env.LLM_COMMAND?['custom']:[])].includes(selected))throw new Error('Невідомий провайдер');
        if(body.model!==undefined&&body.model!=='default')throw new Error('Підтримується лише model: default');
        if(selected==='claude'&&body.allowAnthropicQuota!==true)throw new Error('Claude потребує allowAnthropicQuota: true (uses Anthropic quota)');
        const scope=body.sourceId==='all'?undefined:body.sourceId;
        if(scope!==undefined&&typeof scope!=='string')throw new Error('sourceId має бути рядком');
        const endpoint=new URL(`http://127.0.0.1:${port}/mcp`);if(scope)endpoint.searchParams.set('sourceId',scope);
        const provider=selected==='codex'&&askProvider?askProvider:new CliProvider(selected);
        if(body.stream===true||req.headers.accept?.includes('text/event-stream')){
          res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache','Connection':'keep-alive','X-Accel-Buffering':'no'});res.flushHeaders();
          const emit=(event:import('./ask.ts').ChatEvent)=>{if(!res.destroyed)res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);};
          const heartbeat=setInterval(()=>{if(!res.destroyed)res.write(': heartbeat\n\n');},15000);
          try{const result=await ask(messages,scope,endpoint,provider,selected,emit,tool);emit({type:'answer',...result});emit({type:'done'});}finally{clearInterval(heartbeat);res.end();}return;
        }
        send(200,await ask(messages,scope,endpoint,provider,selected,undefined,tool));return;
      }
      if(req.method==='GET'&&path==='/api/monitor/settings'){send(200,{intervalSeconds:engine.monitorIntervalSeconds,choices:monitorIntervals});return;}
      if(req.method==='POST'&&path==='/api/monitor/settings'){engine.setMonitorInterval(body.intervalSeconds);resetMonitor();send(200,{intervalSeconds:engine.monitorIntervalSeconds,choices:monitorIntervals});return;}
      if(req.method==='GET'&&path==='/api/live/carriers'){send(200,liveCarriers);return;}
      if(req.method==='POST'&&path==='/api/track/live'){send(200,await engine.trackLive(body.sourceId,String(body.container||'').trim().toUpperCase()));return;}
      if(req.method==='GET'&&path==='/api/sources'){send(200,engine.sources());return;}
      if(req.method==='POST'&&path==='/api/watch'){
        if(typeof body.sourceId!=='string'||typeof body.container!=='string'||!/^[A-Z]{4}\d{7}$/.test(body.container))throw new Error('Потрібні sourceId і номер контейнера');
        send(200,await engine.watch(body.sourceId,body.container));return;
      }
      if(req.method==='POST'&&path==='/api/build'){const s=body.sourceId?engine.source(body.sourceId):await engine.add(body.url,body.container);const job=engine.build(s);send(202,{jobId:job.id});return;}
      if(req.method==='POST'&&path==='/api/monitor'){await engine.monitor();send(200,{ok:true});return;}
      if(req.method==='GET'&&path==='/api/track/chat'){send(200,await engine.trackForChat(url.searchParams.get('sourceId')||'',url.searchParams.get('container')||''));return;}
      if(req.method==='GET'&&path==='/api/track'){try{send(200,await engine.track(url.searchParams.get('sourceId')||'',url.searchParams.get('container')||''));}catch(e){send(503,{error:String(e)});}return;}
      const parts=path.split('/'),id=parts[3],action=parts[4];
      if(parts[2]==='jobs'&&req.method==='GET'){const job=engine.state.jobs.find(j=>j.id===id);send(job?200:404,job||{error:'Unknown job'});return;}
      if(parts[2]==='connectors'){
        if(req.method==='GET'){send(200,engine.source(id));return;}
        if(req.method==='POST'&&action==='rollback'){await engine.rollback(id,body.version,body.reviewer||'');send(200,{ok:true});return;}
      }
      if(parts[2]==='sources'&&req.method==='POST'){
        if(action==='format'){engine.format(id,body.version);send(200,{ok:true});return;}
        if(action==='refresh'){await engine.refresh(id);send(200,{ok:true});return;}
      }
      if(parts[2]==='proposals'){
        if(req.method==='GET'){send(200,engine.proposal(id));return;}
        if(req.method==='POST'&&action==='approve'){send(200,await engine.approve(id,body.reviewer||''));return;}
        if(req.method==='POST'&&action==='reject'){engine.reject(id,body.reviewer||'');send(200,{ok:true});return;}
      }
      send(404,{error:'Unknown route'});
    }catch(e){send(409,{error:String(e)});}finally{releaseWrite?.();}
  });
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',()=>resolve());});
  port=(server.address() as import('node:net').AddressInfo).port;
  let monitor:ReturnType<typeof setInterval>;
  function resetMonitor(){clearInterval(monitor);monitor=setInterval(()=>{if(!resetting&&!monitoringActive){monitoringActive=true;monitoring=engine.monitor().catch(console.error).finally(()=>{monitoringActive=false})}},engine.monitorIntervalSeconds*1000);}
  resetMonitor();log('info','http','Server listening',{port});
  return {engine,server,async close(){clearInterval(monitor);await engine.queue;for(const s of streams)s.end();await new Promise<void>(r=>server.close(()=>r()));}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const app=await startServer();console.log('Connector Builder: http://127.0.0.1:'+(process.env.PORT||4317));
  let stopping=false;const stop=async()=>{if(stopping)return;stopping=true;await app.close();};process.on('SIGINT',stop);process.on('SIGTERM',stop);
}
