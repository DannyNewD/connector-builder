import {operation} from './log.ts';
import {readFile} from 'node:fs/promises';
import {lookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import {createHash} from 'node:crypto';
import type {Sample,Event} from './model.ts';
export const container='FFAU1287557';
export const jsonUrl='https://www.yangming.com/api/CargoTracking/GetTracking?paramTrackNo=FFAU1287557&paramTrackPosition=SEARCH&paramRefNo=';
export const htmlUrl='https://www.yangming.com/en/ebusiness/tracking/cargo_tracking';
export const seedSources=[{id:'yangming',container},{id:'yangming-html',container},{id:'one',container:'BMOU1468641'},{id:'thpa',container:'TCKU7986020'}];
export const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export async function fixture(id:string):Promise<Sample>{return JSON.parse(await readFile(new URL(`../fixtures/${id}.json`,import.meta.url),'utf8'));}
export async function fetchPublic(url:string,post?:{body:string;contentType:string}):Promise<Sample>{
  const u=new URL(url);
  let status:number|undefined,bytes=0;
  const finish=operation('fetch','Carrier request',{host:u.hostname,method:post?'POST':'GET'});
  try{
  if(u.protocol!=='https:'||u.username||u.password||u.port)throw new Error('Only public HTTPS sources on port 443');
  const ips=await lookup(u.hostname,{all:true});
  if(!ips.length||ips.some(({address:a})=>isIP(a)===6||/^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a)))throw new Error('Private/local addresses disallowed');
  const r=await fetch(u,{redirect:'error',signal:AbortSignal.timeout(20000),method:post?'POST':'GET',body:post?.body,headers:{...(post?{'Content-Type':post.contentType}:{}),'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'}});
  status=r.status;
  if(!r.ok)throw new Error(`Source HTTP ${r.status}; no bypass or automatic retries`);
  const reader=r.body!.getReader();let body='';const decoder=new TextDecoder();let size=0;
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;bytes=size;if(size>300000){await reader.cancel();throw new Error('Source exceeds 300KB')}body+=decoder.decode(value,{stream:true});}
  if(/challenge-platform|captcha-delivery|<title>Access Denied|Security Check -/i.test(body))throw new Error('Antibot challenge; source closed');
  finish(true,{status,bytes});
  return {url:u.href,fetchedAt:new Date().toISOString(),contentType:r.headers.get('content-type')||'',body};
  }catch(error){finish(false,{status,bytes,reason:error instanceof Error?error.name:'Error'});throw error;}
}
export const liveCarriers=[
  {id:'yangming',label:'Yang Ming',example:container},
  {id:'one',label:'ONE',example:'BMOU1468641'},
  {id:'thpa',label:'ThPA · термінал',example:'TCKU7986020'}
];
export const htmlLiveReason='Yang Ming HTML доступний лише як збережений запис: прямий GET повертає сторінку без подій контейнера, таблицю формує браузер. Для живого пошуку, зокрема списком, оберіть Yang Ming (JSON).';
export function liveCapability(id:string){
  const liveSupported=liveCarriers.some(c=>c.id===id);
  return {liveSupported,...(!liveSupported?{liveReason:id==='yangming-html'?htmlLiveReason:'Для цього джерела немає адаптера живого пошуку.'}:{})};
}
export class LookupError extends Error {
  code:string;
  constructor(code:string,message:string){super(message);this.code=code;}
}
// Reuse the guarded public fetcher; all destinations are known carrier endpoints.
export async function fetchCarrier(id:string,cntr:string,request=fetchPublic):Promise<Sample>{
  if(id==='yangming'){
    const url=new URL(jsonUrl);url.searchParams.set('paramTrackNo',cntr);
    const sample=await request(url.href);const data=JSON.parse(sample.body);
    if(data.successCnt===0||Array.isArray(data.containerList)&&!data.containerList.length)throw new LookupError('not_found','Перевізник не знайшов подій для цього номера. Перевірте номер або спробуйте приклад.');
    return sample;
  }
  if(id==='one'){
    const root='https://ecomm.one-line.com/api/v2/edh/containers/track-and-trace/';
    const search=await request(root+'search',{contentType:'application/json',body:JSON.stringify({page:1,page_length:10,filters:{search_text:cntr,search_type:'CNTR_NO'}})});
    const data=JSON.parse(search.body);
    if(!Array.isArray(data.data))throw new Error('Unexpected carrier search response');
    const match=data.data.find((r:any)=>r.containerNo===cntr&&typeof r.bookingNo==='string'&&r.bookingNo);
    if(!match)throw new LookupError('not_found','ONE не знайшов цей контейнер. Перевірте номер або спробуйте приклад.');
    return request(root+'cop-events?'+new URLSearchParams({booking_no:match.bookingNo,container_no:cntr}));
  }
  if(id==='thpa')return request('https://webportal.thpa.gr/ctreport/container/track',{contentType:'application/x-www-form-urlencoded',body:new URLSearchParams({'report_multiple_container[containerno]':cntr,'report_multiple_container[search]':''}).toString()});
  throw new LookupError('unsupported',liveCapability(id).liveReason!);
}
// Mutation is applied only to the saved payload, never to the carrier.
export function mutate(sample:Sample,version:number):string {
  if(version===1)return sample.body;
  if(sample.contentType.includes('json')){
    const change=(x:any):any=>Array.isArray(x)?x.map(change):x&&typeof x==='object'?Object.fromEntries(Object.entries(x).map(([k,v])=>[({containerList:'equipmentRecords',dcsaStatusInfo:'milestones',moveDate:'occurredLocal',eventDesc:'description',eventClassifie:'certainty'} as Record<string,string>)[k]||k,change(v)])):x;
    const changed=change(JSON.parse(sample.body));
    // ONE's recorded format change: rename the event list, leaving values intact.
    if(new URL(sample.url).hostname==='ecomm.one-line.com' && Array.isArray(changed.data)){changed.milestones=changed.data;delete changed.data;}
    return JSON.stringify(changed);
  }
  return sample.body.replace(/<table\b/g,'<section').replace(/<\/table>/g,'</section>').replace(/<tr\b/g,'<article').replace(/<\/tr>/g,'</article>').replace(/<td\b/g,'<span').replace(/<\/td>/g,'</span>');
}
// Independent, manually inspected control values from the actual capture, not LLM output.
export function oracle(id:string,events:Event[],requireDetails=false) {
  if(requireDetails&&['yangming','yangming-html','one'].includes(id)){
    const load=events.find(e=>e.eventCode==='LOAD');
    const vessel=id==='one'?'ACX PEARL':'ONE MANCHESTER',voyage=id==='one'?'0292N':'047E';
    if(load?.vessel!==vessel||load?.voyage!==voyage)throw new Error(`Missing vessel details on LOAD: expected ${vessel}, voyage ${voyage}`);
    if(id==='one'&&(load?.portRole!=='POL'||events.find(e=>e.eventCode==='DISC')?.portRole!=='POD'))throw new Error('Missing explicit ONE POL/POD roles');
  }
  if(id==='thpa'){
    const expected=[['DISC','2026-11-18T10:37:29','ACT'],['OTHER','2026-11-24T19:52:37','UNKNOWN']];
    if(events.length!==expected.length||events.some((e,i)=>e.eventCode!==expected[i][0]||e.eventTime!==expected[i][1]||e.classifier!==expected[i][2]||e.eventType!=='EQUIPMENT'||e.timeZone!==null||e.location!=='UNKNOWN'))throw new Error('Silent semantic break: ThPA control timeline differs; inspection completion, location and timezone are unspecified');
    return;
  }
  if(id==='one'){
    const expected=[['GTOT','2026-10-06T00:57:00'],['ARRI','2026-10-06T16:03:00'],['LOAD','2026-10-09T19:41:00'],['DEPA','2026-10-10T03:01:00'],['ARRI','2026-10-12T21:54:00'],['DISC','2026-10-14T17:05:00'],['GTOT','2026-10-18T03:18:00'],['GTIN','2026-10-19T08:33:00']];
    const mismatch=events.findIndex((e,i)=>!expected[i]||e.eventCode!==expected[i][0]||e.eventTime!==expected[i][1]||e.classifier!=='ACT'||e.timeZone!==null);
    if(events.length!==expected.length||mismatch!==-1)throw new Error(`Silent semantic break: ONE control timeline differs; expected ${expected.length} events, got ${events.length}. ${mismatch===-1?'':`Event ${mismatch}: expected ${JSON.stringify({eventCode:expected[mismatch]?.[0],eventTime:expected[mismatch]?.[1],classifier:'ACT',timeZone:null})}, actual ${JSON.stringify(events[mismatch])}.`} Use eventLocalPortDate as local time without Z, omit undated rows, empty return is GTIN; arrival/departure describe transport even at Port of Loading/Discharge.`);
    return;
  }
  if(!id.startsWith('yangming'))return;
  const expected=id==='yangming'?[['GTOT','2026-09-20T00:03:00'],['GTIN','2026-09-20T15:52:00'],['LOAD','2026-10-13T20:53:00'],['DEPA','2026-10-14T05:10:00'],['ARRI','2026-11-25T07:14:00'],['DISC','2026-11-25T20:12:00'],['GTOT','2026-11-30T13:35:00']]:[['GTOT','2026-09-20T00:03:00'],['GTIN','2026-09-20T15:52:00'],['LOAD','2026-10-13T20:53:00'],['DISC','2026-11-25T20:12:00'],['GTOT','2026-11-30T13:35:00']];
  if(events.length!==expected.length||events.some((e,i)=>e.eventCode!==expected[i][0]||e.eventTime!==expected[i][1]||e.classifier!=='ACT'||e.timeZone!==null))throw new Error('Silent semantic break: carrier control timeline differs');
}

// New candidates only: compare details with the input, without changing old approved parsers.
// Also accepts the demo's format-2 key/tag mutation. Never supplies missing parser output.
export function sourceDetails(id:string,raw:string,events:Event[]){
  if(!['one','thpa'].includes(id))return;
  const clean=(v:unknown)=>typeof v==='string'?v.replace(/<[^>]*>/g,'').trim():'';
  const expected:Partial<Event>[]=[];
  if(id==='one'){
    const data=JSON.parse(raw),rows=data.data??data.milestones;
    if(!Array.isArray(rows))throw new Error('ONE details: missing event list');
    for(const row of rows){
      if(!row?.eventLocalPortDate)continue;
      const locationName=clean(row.location?.locationName),countryName=clean(row.location?.countryName),locationCode=clean(row.location?.code),facilityName=clean(row.yard?.yardName);
      const name=clean(row.eventName);
      const portRole=/\bPort of Loading\b|\bPOL\b/i.test(name)?'POL':/\bPort of Discharg(?:e|ing)\b|\bPOD\b/i.test(name)?'POD':/\bTransshipment Port\b|\bT\/S Port\b/i.test(name)?'TS':undefined;
      expected.push({eventTime:String(row.eventLocalPortDate).slice(0,19),locationName:locationName||undefined,countryName:countryName||undefined,locationCode:locationCode||undefined,facilityName:facilityName||undefined,portRole,
        location:[locationName,countryName,facilityName].filter(Boolean).join(' · ')||locationCode||'UNKNOWN'});
    }
  }else{
    const decode=(v:string)=>clean(v).replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/&lt;/gi,'<').replace(/&gt;/gi,'>').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").trim();
    for(const row of raw.matchAll(/<(?:tr|article)\b[^>]*>([\s\S]*?)<\/(?:tr|article)>/gi)){
      const cells=[...row[1].matchAll(/<(?:td|span)\b[^>]*>([\s\S]*?)<\/(?:td|span)>/gi)].map(m=>decode(m[1]));
      if(cells.length!==4||!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(cells[3]))continue;
      expected.push({eventTime:cells[3].replace(' ','T'),description:cells[2]});
    }
  }
  if(expected.length!==events.length)throw new Error(`${id} details: dated source rows ${expected.length}, parsed events ${events.length}`);
  const remaining=[...events];
  for(const detail of expected){
    const index=remaining.findIndex(e=>Object.entries(detail).every(([key,value])=>e[key as keyof Event]===value));
    if(index<0)throw new Error(`${id} details omitted or changed: expected ${JSON.stringify(detail)}; same-time events ${JSON.stringify(remaining.filter(e=>e.eventTime===detail.eventTime))}`);
    remaining.splice(index,1);
  }
}

// Availability only, never a substitute parser: prevents blaming a carrier for old code omissions.
export function detailAvailability(id:string,raw:string){
  if(id==='thpa')return {vessel:/vessel|voyage/i.test(raw)?'unknown':'absent',portRole:'unknown'};
  if(id==='one'){
    try{const x=JSON.parse(raw),rows=x.data??x.milestones;
      if(Array.isArray(rows))return {vessel:rows.some(r=>r.vessel?.name||r.edhVessel?.name)?'present':'absent',portRole:rows.some(r=>/Port of (Loading|Discharg)|\bPOL\b|\bPOD\b|Transshipment Port|T\/S Port/i.test(r.eventName))?'present':'absent'};
    }catch{}
  }
  if(id==='yangming'){
    try{const x=JSON.parse(raw),rows=(x.containerList??x.equipmentRecords)?.flatMap((r:any)=>r.dcsaStatusInfo??r.milestones??r.ctStatusInfo??[]);
      if(Array.isArray(rows))return {vessel:rows.some(r=>r.vesselVoyage||/\([A-Z0-9]+\)/i.test(r.tsMode??''))?'present':'absent',portRole:'unknown'};
    }catch{}
  }
  return {vessel:'unknown',portRole:'unknown'};
}

export function missingParserMessage(id:string){const label=liveCarriers.find(c=>c.id===id)?.label||(id==='yangming-html'?'Yang Ming HTML':id);return `Парсер для ${label} ще не побудований — натисніть «Побудувати». Після генерації перегляньте результат і натисніть Approve.`;}
