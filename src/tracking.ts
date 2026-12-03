import type {Event} from './model.ts';

export const missing='джерело цього не дає';
const ordered=(events:Event[])=>[...events].sort((a,b)=>a.eventTime.localeCompare(b.eventTime));
const knownLocation=(e:Event)=>Boolean(e.location&&e.location!=='UNKNOWN');

export function eta(events:Event[]){
  const arrivals=ordered(events).filter(e=>e.eventCode==='ARRI'&&e.eventType==='TRANSPORT');
  const actual=arrivals.filter(e=>e.classifier==='ACT').at(-1)??null;
  const estimate=arrivals.filter(e=>e.classifier==='EST').at(-1)??null;
  // An earlier actual port call must not suppress a later forecast for another port.
  const fulfilled=actual&&estimate&&knownLocation(actual)&&actual.location===estimate.location;
  const event=estimate&&!fulfilled?estimate:actual;
  return {event,kind:event?.classifier==='ACT'?'actual':event?'estimated':'unavailable',actualArrival:actual,estimatedArrival:estimate,
    message:event?(event.classifier==='ACT'?'Зафіксоване прибуття, це не прогноз.':'Прогноз прибуття, не гарантія.') :missing,
    limitation:'Прибуття до точки з події; кінцевий пункт усього перевезення не підтверджений.'};
}

export function route(events:Event[]){
  const movements=ordered(events).filter(e=>knownLocation(e)&&['ACT','EST'].includes(e.classifier)&&
    ((e.eventType==='TRANSPORT'&&['DEPA','ARRI'].includes(e.eventCode))||(e.eventType==='EQUIPMENT'&&['LOAD','DISC'].includes(e.eventCode))));
  const start=movements.find(e=>e.classifier==='ACT'&&['DEPA','LOAD'].includes(e.eventCode))??null;
  const end=movements.filter(e=>['ARRI','DISC'].includes(e.eventCode)).at(-1)??null;
  const actual=movements.filter(e=>e.classifier==='ACT');
  const transshipments=actual.flatMap((e,i)=>{
    if(e.eventCode!=='DISC')return [];
    const next=actual.slice(i+1).find(n=>['LOAD','DISC'].includes(n.eventCode));
    return next?.eventCode==='LOAD'&&next.location===e.location?[{location:e.location,confirmed:false,evidence:[e,next]}]:[];
  });
  return {ports:events.filter(e=>e.portRole).map(e=>({role:e.portRole,location:e.location,event:e})),observedOrigin:start,observedDestination:end,movements,possibleTransshipments:transshipments,
    message:movements.length?'Видимі точки руху; це не підтверджений повний маршрут.':missing,
    limitation:'Ролі портів наведено лише коли джерело їх вказало. Назви місць збережено як у джерелі; вивантаження й повторне завантаження лише вказують на можливу перевалку.'};
}

function comparable(a:Event,b:Event){
  const offset=/(?:Z|[+-]\d{2}:\d{2})$/;
  if(offset.test(a.eventTime)&&offset.test(b.eventTime))return {a:Date.parse(a.eventTime),b:Date.parse(b.eventTime),basis:'absolute'};
  if(!offset.test(a.eventTime)&&!offset.test(b.eventTime)&&a.timeZone&&a.timeZone===b.timeZone)
    return {a:Date.parse(a.eventTime+'Z'),b:Date.parse(b.eventTime+'Z'),basis:'local clock; same reported timezone, DST not resolved'};
  return null;
}

export function delay(events:Event[]){
  const estimates=events.filter(e=>e.classifier==='EST'&&knownLocation(e));
  const comparisons=estimates.flatMap(estimate=>{
    const same=(e:Event)=>e.eventCode===estimate.eventCode&&e.eventType===estimate.eventType&&e.location===estimate.location;
    const actuals=events.filter(e=>e.classifier==='ACT'&&same(e));
    // No leg/voyage IDs: repeated calls at a location cannot be matched reliably.
    if(actuals.length!==1||estimates.filter(same).length!==1)return [];
    const times=comparable(estimate,actuals[0]);
    if(!times||!Number.isFinite(times.a)||!Number.isFinite(times.b))return [];
    const minutes=(times.b-times.a)/60000;
    return [{estimatedEvent:estimate,actualEvent:actuals[0],minutes,basis:times.basis,verdict:minutes>0?'Пізніше прогнозу':minutes<0?'Раніше прогнозу':'За прогнозом'}];
  });
  return {comparisons,message:comparisons.length?'Порівняння лише зі збереженим прогнозом, не з початковим розкладом.':missing,
    limitation:'Потрібні однозначна пара EST/ACT тієї самої події в тому самому місці та порівнювані часові зони. Відсутність пари не означає відсутності затримки.'};
}

export type EventFilter={eventType?:Event['eventType'];from?:string;to?:string;pastDays?:number};
export function history(events:Event[],filter:EventFilter,now=new Date()){
  if(filter.pastDays!==undefined&&(filter.from||filter.to))throw new Error('Use pastDays or from/to, not both');
  const to=filter.pastDays!==undefined?now.toISOString().slice(0,10):filter.to;
  const from=filter.pastDays!==undefined?new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()-filter.pastDays+1)).toISOString().slice(0,10):filter.from;
  if(from&&to&&from>to)throw new Error('from must not exceed to');
  return {events:ordered(events).filter(e=>(!filter.eventType||e.eventType===filter.eventType)&&(!from||e.eventTime.slice(0,10)>=from)&&(!to||e.eventTime.slice(0,10)<=to)),
    filter:{eventType:filter.eventType,from,to},basis:'Дати подій як у джерелі, обидві межі включно. За тиждень — 7 календарних днів до сьогодні (дата UTC). Порожня історія не доводить відсутність руху.'};
}

export function compare(rows:{container:string;events?:Event[];error?:string;[key:string]:unknown}[]){
  const statuses=rows.map(({events,...row})=>({...row,arrival:events?eta(events):null,lastActual:events?ordered(events).filter(e=>e.classifier==='ACT').at(-1)??null:null}));
  const [a,b]=statuses.map(s=>s.arrival?.event);
  const times=a&&b&&knownLocation(a)&&a.location===b.location&&a.classifier===b.classifier?comparable(a,b):null;
  const earlier=times&&Number.isFinite(times.a)&&Number.isFinite(times.b)?(times.a===times.b?'same':statuses[times.a<times.b?0:1].container):null;
  return {containers:statuses,earlier,basis:times?.basis??null,message:earlier?(earlier==='same'?'Час прибуття однаковий.':`Раніше ${a?.classifier==='ACT'?'прибув':'очікується'} ${earlier}.`):'Надійно визначити, хто прибуде раніше, неможливо: джерело цього не дає.',
    limitation:'Порівнюються прибуття одного типу до того самого місця з порівнюваними часовими зонами. Статуси кожного контейнера наведено окремо.'};
}

export function vessel(events:Event[],availability?:{vessel?:string}){
  const evidence=ordered(events).filter(e=>e.vessel||e.voyage);
  const latest=evidence.filter(e=>e.classifier==='ACT').at(-1)??evidence.at(-1);
  return {vessel:latest?.vessel??null,voyage:latest?.voyage??null,event:latest??null,evidence,
    message:latest?'Судно та рейс із останньої події, де вони вказані; це не підтвердження поточного перебування на борту.':availability?.vessel==='absent'?missing:'Парсер не витягнув дані про судно; потрібне оновлення парсера або перевірка сирої відповіді.',
    availability:latest?'extracted':availability?.vessel??'unknown'};
}
