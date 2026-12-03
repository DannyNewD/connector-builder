import {operation} from './log.ts';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import type {Event} from './model.ts';
export async function parse(code:string,raw:string,container:string,version?:string):Promise<Event[]> {
  const finish=operation('parser','Sandbox run',{version:version||'candidate:'+createHash('sha256').update(code).digest('hex').slice(0,12),bytes:Buffer.byteLength(raw)});
  try{
  const runner=fileURLToPath(new URL('./sandbox-runner.cjs',import.meta.url));
  const events=await new Promise<Event[]>((resolve,reject)=>{
    const child=spawn(process.execPath,['--permission',`--allow-fs-read=${runner}`,'--max-old-space-size=48',runner],{env:{},windowsHide:true,stdio:['pipe','pipe','pipe']});
    let out='',err='';const timer=setTimeout(()=>child.kill(),2500);
    child.stdout.on('data',d=>{out+=d;if(out.length>200000)child.kill();});
    child.stderr.on('data',d=>{err=(err+d).slice(-2000)});
    child.on('error',e=>{clearTimeout(timer);reject(e)});
    child.on('close',code=>{clearTimeout(timer);try{if(code!==0)throw new Error(`Parser failed: ${err||'resource limit'}`);resolve(JSON.parse(out))}catch(e){reject(e)}});
    child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify({code,raw,container}));
  });
  finish(true,{events:events.length});return events;
  }catch(error){finish(false,{reason:error instanceof Error?error.name:'Error'});throw error;}
}
export function validate(events:Event[],container:string) {
  if(!Array.isArray(events)||!events.length||events.length>300)throw new Error('Silent break: empty/oversized events');
  const seen=new Set<string>();let last='';
  for(const e of events){
    if(e.container!==container||!['SHIPMENT','TRANSPORT','EQUIPMENT'].includes(e.eventType)||!['ACT','EST','PLN','UNKNOWN'].includes(e.classifier)||!['GTIN','GTOT','LOAD','DISC','ARRI','DEPA','CONF','OTHER'].includes(e.eventCode)||typeof e.location!=='string'||!e.location.trim()||typeof e.eventTime!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(e.eventTime)||!Number.isFinite(Date.parse(e.eventTime)))throw new Error('Silent break: invalid normalized event');
    if(['ARRI','DEPA'].includes(e.eventCode)&&e.eventType!=='TRANSPORT')throw new Error('Silent break: movement is not TRANSPORT');
    if(['GTIN','GTOT','LOAD','DISC'].includes(e.eventCode)&&e.eventType!=='EQUIPMENT')throw new Error('Silent break: handling is not EQUIPMENT');
    if(e.timeZone!==null&&typeof e.timeZone!=='string')throw new Error('Missing timezone uncertainty');
    for(const field of ['vessel','voyage'] as const)if(e[field]!==undefined&&(typeof e[field]!=='string'||!e[field]!.trim()||e[field]!.length>200))throw new Error('Invalid vessel/voyage');
    for(const field of ['locationName','countryName','locationCode','facilityName','description'] as const)if(e[field]!==undefined&&(typeof e[field]!=='string'||!e[field]!.trim()||e[field]!.length>500))throw new Error(`Invalid ${field}`);
    if(e.portRole!==undefined&&!['POL','POD','TS'].includes(e.portRole))throw new Error('Invalid port role');
    const key=JSON.stringify(e);if(seen.has(key)||e.eventTime<last)throw new Error('Duplicate or unordered events');seen.add(key);last=e.eventTime;
  }
}
