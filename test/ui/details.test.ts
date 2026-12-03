import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Engine} from '../../src/engine.ts';
import {startServer} from '../../src/server.ts';
import {fixture,sourceDetails,liveCarriers,htmlLiveReason,mutate} from '../../src/sources.ts';
import {validate} from '../../src/sandbox.ts';
import {route,history} from '../../src/tracking.ts';
import type {Event} from '../../src/model.ts';
import {chromium} from 'playwright';

const event=(fields:Partial<Event>={}):Event=>({container:'TEST1234567',eventType:'EQUIPMENT',eventCode:'OTHER',eventTime:'2026-12-01T10:00:00',timeZone:null,classifier:'UNKNOWN',location:'UNKNOWN',...fields});

test('UI shows inspection names and geography in detail/bulk, and hides HTML live',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'details-ui-'));
  const app=await startServer(0,new Engine(dir));
  let browser:Awaited<ReturnType<typeof chromium.launch>>|undefined;
  try{
    browser=await chromium.launch({headless:true});
    const page=await browser.newPage();const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(`http://127.0.0.1:${(app.server.address() as any).port}`);
    await page.locator('#sources button').filter({hasText:'Yang Ming / HTML'}).click();
    await page.locator('#source-live-note').waitFor({state:'visible'});
    assert.equal(await page.locator('#live').isVisible(),false);
    assert.match(await page.locator('#source-live-note').innerText(),/JSON/);
    await page.waitForFunction(()=>document.querySelectorAll('#lookup-carrier option').length===3);
    assert.ok(!(await page.locator('#lookup-carrier').innerText()).includes('HTML'));
    // Exercise the real renderers with normalized API-shaped data, no carrier or LLM calls.
    const shown=await page.evaluate<{descriptions:string[];detail:string;bulk:string}>(`(() => {
      const base={container:'TEST1234567',eventType:'EQUIPMENT',eventCode:'OTHER',eventTime:'2026-12-01T10:00:00',timeZone:null,classifier:'UNKNOWN',location:'UNKNOWN'};
      const descriptions=['SAMPLING','CUSTOMS SAMPLING','WEIGHING','UNFAMILIAR INSPECTION'].map(description=>eventLabel({...base,description}));
      const data={ok:true,sourceId:'one',container:'TEST1234567',mode:'live',sourceUrl:'https://example.com',capturedAt:'2026-12-03T13:00:00Z',events:[{...base,eventCode:'LOAD',classifier:'ACT',location:'MANILA · PHILIPPINES · MICT',portRole:'TS',description:'SAMPLING'}]};
      renderLiveResult(data);
      const row={data,container:data.container,carrier:'ONE',state:'found',el:document.createElement('tr')};paintBulkRow(row);
      return {descriptions,detail:document.getElementById('lookup-result').textContent,bulk:row.el.textContent};
    })()`);
    assert.deepEqual(shown.descriptions,['Відбір проб','Митний відбір проб','Зважування','UNFAMILIAR INSPECTION']);
    for(const text of [shown.detail,shown.bulk]){assert.match(text,/MANILA · PHILIPPINES · MICT/);assert.match(text,/Відбір проб/);}
    assert.match(shown.detail,/Порт перевалки/);assert.deepEqual(errors,[]);
  }finally{await browser?.close();await app.close();await rm(dir,{recursive:true,force:true});}
});
