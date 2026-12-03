import {readFile} from 'node:fs/promises';

export async function chatExamples(){
  const examples=JSON.parse(await readFile(new URL('../fixtures/examples.json',import.meta.url),'utf8')) as {source:string;container:string}[];
  return [...new Set(examples.map(e=>e.source))].map(sourceId=>{
    const containers=examples.filter(e=>e.source===sourceId).map(e=>e.container);
    const first=containers[0],second=containers[1]??first;
    return {sourceId,questions:[
      sourceId==='thpa'?`Який стан контейнера ${first}?`:`Де контейнер ${first}?`,
      ...(sourceId==='thpa'?[]:[`Коли прибуде ${second}?`,`Який маршрут ${first}?`,`На якому судні ${first}?`]),
      `Що сталося з ${first} за тиждень?`,
      ...(containers.length>1?[`Порівняй ${first} і ${second}`]:[]),
      `Стеж за ${first}`
    ],note:'Живий пошук із кешем до 3 хвилин. Стеження — демо збереженого номера через SSE. Оцінка затримки потребує сумісних EST/ACT та часових зон.'};
  });
}
