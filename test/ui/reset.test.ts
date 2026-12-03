import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Engine} from '../../src/engine.ts';
import {startServer} from '../../src/server.ts';
import {log,logBuffer} from '../../src/log.ts';
import {chromium} from 'playwright';

test('source reset preserves the migrated parser before a break, including after reload and repair',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'reset-baseline-'));
  const engine=new Engine(dir);
  const app=await startServer(0,engine);
  let browser:Awaited<ReturnType<typeof chromium.launch>>|undefined;
  try{
    engine.setMonitorInterval(300);
    const source=engine.source('yangming');source.control=false;
    const event={container:source.container,eventType:'EQUIPMENT',eventCode:'LOAD',eventTime:'2026-12-01T10:00:00',timeZone:null,classifier:'ACT',location:'Port'};
    const version=(id:string,details={})=>({id,code:`function parse(){return [${JSON.stringify({...event,...details})}]}`,reviewer:'test',approvedAt:'2026-12-03',proposalId:id});
    source.versions.push(version('legacy'),version('migrated',{vessel:'TEST VESSEL',voyage:'0001N'}));
    source.activeVersion='migrated';source.health='healthy';engine.save();
    browser=await chromium.launch({headless:true});const page=await browser.newPage();
    await page.goto('http://127.0.0.1:'+(app.server.address() as any).port);
    await page.waitForFunction(()=>document.querySelector('#raw')?.textContent?.includes('TEST VESSEL'));
    // Resetting format 1 must not select the historical parser that lost details.
    await page.locator('#reset-demo').click();await page.locator('#reset-yes').click();
    await page.waitForFunction(()=>document.querySelector('#notice')?.textContent?.includes('скинуто'));
    assert.equal(source.activeVersion,'migrated');
    await page.locator('#break').click();
    await page.waitForFunction(()=>document.querySelector<HTMLSelectElement>('#format')?.value==='2'&&!document.querySelector<HTMLButtonElement>('#reset-demo')?.disabled);
    // A subsequently approved repair must not replace the remembered baseline.
    source.versions.push(version('repair',{vessel:'TEST VESSEL',voyage:'0001N'}));source.activeVersion='repair';engine.save();
    await page.reload();
    await page.waitForFunction(()=>document.querySelector<HTMLSelectElement>('#format')?.value==='2'&&!document.querySelector<HTMLButtonElement>('#reset-demo')?.disabled);
    await page.locator('#reset-demo').click();
    assert.match(await page.locator('#reset-description').innerText(),/migrated/);
    await page.locator('#reset-yes').click();
    await page.waitForFunction(()=>document.querySelector('#notice')?.textContent?.includes('скинуто'));
    assert.equal(source.activeVersion,'migrated');assert.equal(source.formatVersion,1);
    await page.waitForFunction(()=>document.querySelector('#raw')?.textContent?.includes('TEST VESSEL'));
  }finally{await browser?.close();await app.close();await rm(dir,{recursive:true,force:true});}
});
