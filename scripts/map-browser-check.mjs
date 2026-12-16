import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import express from 'express';
import {createApp} from '../server.js';
import {execFileSync} from 'node:child_process';
import {mkdtemp,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const {app,db}=createApp(':memory:');
const server=app.listen(0);await new Promise(r=>server.once('listening',r));
const staticApp=express();
staticApp.get('/standalone.html',(req,res)=>res.sendFile(join(temp,'demo.html')));
const staticServer=staticApp.use(express.static(fileURLToPath(new URL('../docs',import.meta.url)))).listen(0);await new Promise(r=>staticServer.once('listening',r));
const base=`http://127.0.0.1:${server.address().port}`;
const temp=await mkdtemp(join(tmpdir(),'neighborrent-map-'));
execFileSync(process.execPath,['scripts/build-standalone-demo.mjs',join(temp,'demo.html')]);
const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
const errors=[];
try {
 for(const initialUrl of [base,`http://127.0.0.1:${staticServer.address().port}`,`http://127.0.0.1:${staticServer.address().port}/standalone.html`]) {
  let url=initialUrl;
  const page=await browser.newPage({viewport:{width:1440,height:1000}});page.on('pageerror',e=>errors.push(e.message));
  // Avoid third-party network dependencies in repeatable tests; production uses OSM base tiles.
  await page.route('https://tile.openstreetmap.org/**',route=>route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7ioAAAAASUVORK5CYII=','base64')}));
  console.log('Checking map:',url);
  await page.goto(url);await page.locator('#result-count').filter({hasText:'20 items'}).waitFor();
  await expect(page.locator('.leaflet-container')).toHaveCount(0);
  const location=page.locator(url===base?'#search-form input[name=area]':'#catalog-form input[name=location]');
  await location.fill('93301');
  await page.getByLabel('Distance',{exact:true}).selectOption('5');
  await expect(page.locator('.distance-badge').first()).toBeVisible();
  await expect(page.getByLabel('Sort by')).toHaveValue('nearest');
  await page.getByRole('button',{name:'Show map',exact:true}).click();
  await expect(page.locator('.leaflet-interactive').first()).toBeVisible();
  const count=await page.locator(url===base?'#results .item-card':'#results .demo-card').count();assert.ok(count>0&&count<20);
  await page.locator('.leaflet-interactive').first().focus();
  await page.locator('.leaflet-interactive').first().press('Enter');
  await page.locator('.map-popup button').first().click();
  await expect(page.locator('#modal')).toBeVisible();
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await expect(page.locator('#modal')).toBeHidden();
  await page.setViewportSize({width:390,height:844});
  await expect(page.locator('.rental-map')).toBeVisible();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  if(url===base){await mkdir('/workspace/artifacts',{recursive:true});await page.screenshot({path:'/workspace/artifacts/neighborrent-map-mobile.png',fullPage:true});}
  await location.fill('California');
  await page.getByRole('button',{name:/^Search/}).click();
  await expect(page.locator('#search-error')).toContainText('specific city');
  await expect(page.locator('#results .item-card')).toHaveCount(0);
  await location.fill('');
  await page.getByRole('button',{name:'Reset',exact:true}).click();
  await expect(page.locator('#result-count')).toContainText('20 items');
  await expect(page.getByLabel('Distance',{exact:true})).toHaveValue('');
  await page.close();
 }
 assert.deepEqual(errors,[]);console.log('Map browser checks passed for full app, static demo, standalone HTML bytes, radius, sorting, marker detail links, invalid origins, reset and mobile layout.');
}finally{await browser.close();await new Promise(r=>server.close(r));await new Promise(r=>staticServer.close(r));db.close();await rm(temp,{recursive:true,force:true});}
