'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {prepareDelivery,createScannerDelivery}=require('../lib/scanner-delivery.cjs');
const orders=[{id:1,po_number:'PO-FIXTURE',company_id:1,company_code:'KOB'}];
const event={po_so:'PO-FIXTURE',_origin:'scan:fixture',etd:'2026-01-01',vessel:'FIXTURE SHIP',voyage:'123S',bl_awb:'BL-FIXTURE',mode:'sea',origin:'NINGBO, CHINA',dest:'BANGKOK, THAILAND'};
test('scanner binds Odoo company and shipment, preserves manual values, and does not copy stages or money',()=>{
 const row={po_so:'PO-FIXTURE',bl_awb:'BL-FIXTURE',_shipmentId:'shp_'+'a'.repeat(32),_ts:10,etd:'2025-01-01',vessel:'MANUAL SHIP',forwarder:'',_src:{etd:'scan:old@2025-01-01',vessel:'manual@2025-01-01',forwarder:'manual@2025-01-01'}};
 const p=prepareDelivery({...event,forwarder:'Scanner forwarder',amount:999,stage:'received'},[row],orders);assert.equal(p.forwarder,undefined,'a manually cleared field stays empty');
 assert.equal(p.company_id,1);assert.equal(p._baseTs,10);assert.equal(p._shipmentId,row._shipmentId);assert.equal(p.vessel,undefined);assert.equal(p.stage,undefined);assert.equal(p.amount,undefined);assert.deepEqual(p._overwriteFields,['etd']);assert.equal(p.poRefs[0].odooOrderId,1);
 assert.throws(()=>prepareDelivery(event,[],orders.concat({...orders[0],company_id:2})),/Ambiguous/);
 assert.throws(()=>prepareDelivery(event,[row,{...row}],orders),/Ambiguous/);
 assert.throws(()=>prepareDelivery(event,[{...row,company:'BTV'}],orders),/company mismatch/);
});
test('persistent queue retries only failed destinations after restart and fails closed on corrupt queue',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'scanner-delivery-')),file=path.join(dir,'queue.json');let offline=true;const writes={local:0,cloud:0};
 const targets=[{id:'local'},{id:'cloud'}],request=async(t,route)=>{if(t.id==='cloud'&&offline)throw Error('offline');if(route==='/api/tracking')return {ok:true,rows:[]};if(route==='/api/import-pos')return {ok:true,via:'api',stale:false,rows:orders};writes[t.id]++;return {ok:true,applied:1};};
 try{let client=createScannerDelivery({file,targets,request});client.enqueue(event);client.enqueue(event);let r=await client.drain();assert.equal(r.pending,1);assert.equal(writes.local,1);offline=false;client=createScannerDelivery({file,targets,request});r=await client.drain();assert.equal(r.pending,0);assert.equal(writes.local,1);assert.equal(writes.cloud,1);fs.writeFileSync(file,'{}');assert.throws(()=>client.enqueue(event),/Invalid/);}finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('real HTTP scanner advances stage, retains manual status, and refuses stale fill-only revisions',async()=>{
 const {fixture}=require('./persistence-permissions.cjs');const f=await fixture([{po_so:'PO-FIXTURE',company:'KOB',_board:'import',stage:'po',_ts:100}]);
 try{let rows=(await f.request('/api/tracking')).body.rows;let payload=prepareDelivery(event,rows,orders);const r=await f.request('/api/tracking/upsert',payload);assert.equal(r.status,200);rows=(await f.request('/api/tracking')).body.rows;assert.equal(rows[0].stage,'etd');
  payload=prepareDelivery(event,rows,orders);const manual=await f.request('/api/tracking/upsert',{po_so:'PO-FIXTURE',_shipmentId:rows[0]._shipmentId,_baseTs:rows[0]._ts,_stageManual:true,stage:'received'});assert.equal(manual.status,200);assert.equal((await f.request('/api/tracking/upsert',payload)).status,409);
  rows=(await f.request('/api/tracking')).body.rows;assert.equal((await f.request('/api/tracking/upsert',prepareDelivery(event,rows,orders))).status,200);assert.equal((await f.request('/api/tracking')).body.rows[0].stage,'received');
 }finally{await f.close();}
});
test('a blocked event cannot be overtaken by a newer event for the same destination and PO',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'scanner-order-'));let offline=true;const writes=[];
 const request=async(t,route,body)=>{if(route==='/api/tracking')return {ok:true,rows:[]};if(route==='/api/import-pos')return {ok:true,via:'api',stale:false,rows:orders};if(offline&&body.etd===event.etd)throw Error('first event unavailable');writes.push(body.etd);return {ok:true,applied:1};};
 try{const client=createScannerDelivery({file:path.join(dir,'queue.json'),targets:[{id:'cloud'}],request});client.enqueue(event);client.enqueue({...event,etd:'2026-01-02'});assert.equal((await client.drain()).pending,2);assert.deepEqual(writes,[]);offline=false;assert.equal((await client.drain()).pending,0);assert.deepEqual(writes,['2026-01-01','2026-01-02']);}finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('legacy rows without a revision use the server zero baseline and receive a real revision',async()=>{
 const {fixture}=require('./persistence-permissions.cjs');const f=await fixture([{po_so:'PO-FIXTURE',company:'KOB',_board:'import'}]);try{
  const rows=(await f.request('/api/tracking')).body.rows,payload=prepareDelivery(event,rows,orders);assert.equal(payload._baseTs,0);
  assert.equal((await f.request('/api/tracking/upsert',payload)).status,200);const row=(await f.request('/api/tracking')).body.rows[0];assert.ok(row._ts>0);assert.equal(row.stage,'etd');
  assert.equal((await f.request('/api/tracking/upsert',payload)).status,409,'the old zero baseline cannot overwrite its first update');
 }finally{await f.close();}
});
