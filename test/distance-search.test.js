import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { milesBetween, validPoint, distanceOrigin, locateListing } from '../docs/geo.js';
import { createLocationSearch } from '../docs/location-search.js';
import directory from '../docs/us-locations.json' with {type:'json'};
import catalog from '../docs/catalog.json' with {type:'json'};
const search = createLocationSearch(directory, catalog);

test('distances use real area centers and reject ambiguous or invalid origins', () => {
  assert.equal(milesBetween({latitude:0,longitude:0},{latitude:0,longitude:0}),0);
  const distance = milesBetween({latitude:40.7128,longitude:-74.006},{latitude:34.0522,longitude:-118.2437});
  assert.ok(distance > 2440 && distance < 2450);
  assert.equal(validPoint({latitude:null,longitude:0}),false);
  assert.equal(milesBetween({latitude:91,longitude:0},{latitude:0,longitude:0}),null);
  assert.throws(()=>distanceOrigin(search,'Springfield'),/specific city/);
  assert.throws(()=>distanceOrigin(search,'California'),/specific city/);
  assert.throws(()=>distanceOrigin(search,'99999'),/not found/);
  assert.ok(validPoint(distanceOrigin(search,'93301')));
  assert.ok(validPoint(distanceOrigin(search,'Bakersfield, CA')));
  assert.equal(locateListing(search,{area:'Unknown garage'}),null);
  assert.ok(validPoint(locateListing(search,{pickup_zip:'93301'})));
});

test('radius search filters and sorts server results, preserves filters, and saves owner ZIP updates', async t => {
  const {app,db}=createApp(':memory:');const server=app.listen(0);await new Promise(r=>server.once('listening',r));
  t.after(async()=>{await new Promise(r=>server.close(r));db.close();});
  const base=`http://127.0.0.1:${server.address().port}`;let cookie='';
  async function request(url,body,method=body?'POST':'GET') {
    const res=await fetch(base+url,{method,headers:{'Content-Type':'application/json',cookie},body:body?JSON.stringify(body):undefined});
    if(res.headers.get('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];
    return {status:res.status,data:await res.json()};
  }
  await request('/api/auth/register',{name:'Map owner',email:'map@example.com',password:'map-owner-password'});
  const fields={title:'Map test drill',area:'Private pickup area',category:'Tools & DIY',price:9,description:'Pickup by arrangement.'};
  const local=await request('/api/listings',{...fields,pickup_zip:'93301'});
  const far=await request('/api/listings',{...fields,pickup_zip:'10001'});
  const unknown=await request('/api/listings',fields);
  assert.equal(local.status,201);assert.equal(far.status,201);assert.equal(unknown.status,201);
  assert.equal((await request('/api/listings',{...fields,pickup_zip:'99999'})).status,400);
  const result=await request('/api/listings?near=93301&radius=5&sort=nearest');
  assert.equal(result.status,200);assert.ok(result.data.some(x=>x.id===local.data.id));
  assert.ok(!result.data.some(x=>[far.data.id,unknown.data.id].includes(x.id)));
  assert.ok(result.data.every(x=>x.distance_miles>=0&&x.distance_miles<=5&&x.location.approximate));
  assert.ok(result.data.every((x,i,all)=>!i||x.distance_miles>=all[i-1].distance_miles));
  const filtered=await request('/api/listings?near=93301&radius=5&sort=nearest&q=Map%20test&category=Tools%20%26%20DIY&max=10');
  assert.deepEqual(filtered.data.map(x=>x.id),[local.data.id]);
  assert.equal((await request('/api/listings?near=93301&radius=5&max=8')).data.length,0);
  for(const query of ['near=Springfield&radius=25','near=California&radius=25','radius=25','near=93301&radius=NaN','near=93301&radius=0','near=93301&radius=101','sort=nearest','radius=5&radius=10']) assert.equal((await request('/api/listings?'+query)).status,400,query);
  const all=await request('/api/listings');assert.ok(all.data.some(x=>x.id===unknown.data.id&&x.location===null));
  await request('/api/listings/'+unknown.data.id,{pickup_zip:'93301'},'PATCH');
  assert.equal((await request('/api/listings/'+unknown.data.id)).data.pickup_zip,'93301');
  assert.ok((await request('/api/listings?near=93301&radius=5')).data.some(x=>x.id===unknown.data.id));
  assert.equal((await request('/api/listings/'+local.data.id,{pickup_zip:'invalid'},'PATCH')).status,400);
  for(const file of ['/geo.js','/rental-map.js','/map.css','/vendor/leaflet.js','/us-locations.json'])assert.equal((await fetch(base+file)).status,200,file);
});
