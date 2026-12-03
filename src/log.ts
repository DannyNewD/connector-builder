import {EventEmitter} from 'node:events';

export type Level='debug'|'info'|'warn'|'error';
export type Category='http'|'fetch'|'parser'|'llm'|'tests'|'monitor'|'approval'|'mcp'|'engine';
export type LogLine={id:number;time:string;level:Level;category:Category;message:string;detail:Record<string,unknown>};
// Process-local diagnostics, deliberately separate from the persisted workflow audit.
export const logEvents=new EventEmitter();
logEvents.setMaxListeners(0);
export const logBuffer:LogLine[]=[];
const runId=Date.now().toString(36);
let sequence=0;
export const logRunId=runId;
function metadata(value:unknown,depth=0):unknown{
  if(depth>4)return '[truncated]';
  if(typeof value==='string')return value.slice(0,256);
  if(Array.isArray(value))return value.slice(0,20).map(item=>metadata(item,depth+1));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).slice(0,20).map(([key,item])=>[key,/prompt|secret|token|password|authorization|cookie|headers|stderr|^raw$|^body$|^code$/i.test(key)?'[redacted]':metadata(item,depth+1)]));
  return value;
}
export function log(level:Level,category:Category,message:string,detail:Record<string,unknown>={}){
  // Callers supply metadata only: no payloads, prompts, headers, CLI output or URLs with queries.
  const line:LogLine={id:++sequence,time:new Date().toISOString(),level,category,message,detail:metadata(detail) as Record<string,unknown>};
  logBuffer.push(line);if(logBuffer.length>1000)logBuffer.shift();
  logEvents.emit('line',line);return line;
}
export function operation(category:Category,message:string,detail:Record<string,unknown>={}){
  const started=performance.now(),operationId=sequence+1;
  log('debug',category,message+' started',{...detail,operationId});
  return (ok:boolean,extra:Record<string,unknown>={})=>log(ok?'info':'error',category,message+(ok?' completed':' failed'),{...detail,operationId,...extra,ms:Math.round(performance.now()-started)});
}
