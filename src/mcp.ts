import {operation} from './log.ts';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {z} from 'zod';
import type {Event} from './model.ts';
import {eta,route,delay,history,compare,vessel} from './tracking.ts';
export interface Backend {sources():unknown|Promise<unknown>; track(id:string,container:string):Promise<unknown>;watch?(id:string,container:string):Promise<unknown>}
export function mcp(backend:Backend){
  const server=new McpServer({name:'connector-builder',version:'1.0.0'});
  const logged=async<T>(tool:string,args:Record<string,unknown>,run:()=>Promise<T>)=>{const finish=operation('mcp','Tool call',{tool,args});try{const value=await run();finish(!(value as any)?.isError);return value;}catch(error){finish(false,{reason:'Tool execution rejected'});throw error;}};
  const result=(data:unknown)=>({content:[{type:'text' as const,text:JSON.stringify(data)}]});
  const guarded=async(tool:string,args:Record<string,unknown>,work:()=>Promise<unknown>)=>logged(tool,args,async()=>{try{return result(await work())}catch(e){return {...result({message:'Немає доступного запису або схваленого парсера.',error:String(e)}),isError:true}}});
  const input={sourceId:z.string(),container:z.string().regex(/^[A-Z]{4}\d{7}$/)};
  const read=async(sourceId:string,container:string)=>await backend.track(sourceId,container) as {events:Event[];[key:string]:unknown};
  const derived=async(sourceId:string,container:string,fn:(events:Event[])=>unknown)=>{
    const {events,...provenance}=await read(sourceId,container);
    return {...provenance,container,data:fn(events)};
  };
  server.registerTool('list_sources',{title:'Доступні джерела та стан їхніх конекторів',description:'Real source URLs, capture provenance, connector versions and health'},async()=>logged('list_sources',{},async()=>result(await backend.sources())));
  server.registerTool('connector_health',{title:'Чи готовий конектор обраного джерела',description:'Connector readiness, approved version and health for a source; does not track a container.',inputSchema:{sourceId:z.string()}},async({sourceId})=>logged('connector_health',{sourceId},async()=>{const sources=await backend.sources() as any[];return result(sources.find(s=>s.id===sourceId)||{error:'Unknown source'}); }));
  server.registerTool('track_container',{title:'Останні відомі події контейнера з живого джерела',description:'Normalized events from the approved generated parser. Includes recorded/live provenance.',inputSchema:{sourceId:z.string(),container:z.string()}},async({sourceId,container})=>logged('track_container',{sourceId,container},async()=>{try{return result(await backend.track(sourceId,container))}catch(e){return {...result({error:String(e)}),isError:true}}}));
  server.registerTool('get_eta',{title:'Фактичне або прогнозоване прибуття за подіями',description:'Arrival time and ACT (already arrived) vs EST (forecast), with supporting arrival events. Does not promise final destination.',inputSchema:input},async(args)=>guarded('get_eta',args,()=>derived(args.sourceId,args.container,eta)));
  server.registerTool('get_route',{title:'Відомі точки руху та можливі перевалки',description:'Observed movement locations and possible transshipments supported by events. Explicit POL/POD/TS roles are included when the source reports them.',inputSchema:input},async(args)=>guarded('get_route',args,()=>derived(args.sourceId,args.container,route)));
  server.registerTool('get_vessel',{title:'Судно та рейс за подіями перевізника',description:'Fetch container events and report explicit vessel/voyage with supporting dated evidence. Historical vessel does not imply currently onboard. Missing extraction may require rebuilding the approved parser.',inputSchema:input},async(args)=>guarded('get_vessel',args,async()=>{
    const {events,...provenance}=await read(args.sourceId,args.container);
    return {...provenance,container:args.container,...vessel(events,provenance.availability as {vessel?:string})};
  }));
  server.registerTool('check_delay',{title:'Порівняння прогнозу й факту, коли даних достатньо',description:'Compare unambiguous estimated and actual matching events at the same location with comparable timezones. Missing evidence is not an on-time verdict.',inputSchema:input},async(args)=>guarded('check_delay',args,()=>derived(args.sourceId,args.container,delay)));
  server.registerTool('list_events',{title:'Історія подій контейнера з фільтрами',description:'Event history, optionally filtered by eventType and inclusive calendar dates from/to (YYYY-MM-DD), OR pastDays (7 for за тиждень, relative to today UTC). No fabricated events.',inputSchema:{...input,eventType:z.enum(['SHIPMENT','TRANSPORT','EQUIPMENT']).optional(),from:z.iso.date().optional(),to:z.iso.date().optional(),pastDays:z.number().int().min(1).max(3660).optional()}},async(args)=>guarded('list_events',args,()=>derived(args.sourceId,args.container,events=>history(events,args))));
  server.registerTool('compare_containers',{title:'Порівняння двох контейнерів одного джерела',description:'Side-by-side last actual status and arrival for exactly two different containers in one source. Retains missing-record errors per container. Ranks arrivals only at the same place with comparable timezones and classifiers.',inputSchema:{sourceId:z.string(),containers:z.array(input.container).length(2).refine(a=>a[0]!==a[1],'Use two different containers')}},async(args)=>guarded('compare_containers',args,async()=>compare(await Promise.all(args.containers.map(async container=>{
    try{return {container,...await read(args.sourceId,container)}}catch{return {sourceId:args.sourceId,container,error:'Немає доступного запису або схваленого парсера; джерело цього не дає.'}}
  })))));
  server.registerTool('watch_container',{title:'Демо-стеження за змінами збереженого запису',description:'Register a demo in-memory watch of the recorded container. Monitor emits watch.new_event on /api/events SSE when the saved normalized events change. Webhook idea only: no external webhook or automatic live fetch; resets on restart. Use only for an explicit watch request.',inputSchema:input},async(args)=>guarded('watch_container',args,async()=>{
    if(!backend.watch)throw new Error('Watching unavailable');
    return backend.watch(args.sourceId,args.container);
  }));
  return server;
}
