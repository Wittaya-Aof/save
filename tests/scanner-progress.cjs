'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path');
const {billNumber}=require('../lib/scanner-document.cjs');
test('B/L extraction ignores invoice numbers and address tokens and reads the transport file',()=>{
 const text='=== FILE: invoice.pdf ===\nXS072610017\n213000JIANGSU\n=== FILE: actual HBL.pdf ===\n213000JIANGSU\nLQDBKK2600391\nBILL OF LADING';
 assert.equal(billNumber(text),'LQDBKK2600391');assert.equal(billNumber('=== FILE: packing.pdf ===\n16PACKAGES\n51SINNSATHORNTOWER'),null);
 assert.equal(billNumber('=== FILE: A HBL.pdf ===\nABC123456\n=== FILE: B HBL.pdf ===\nDEF123456'),null);
});
test('terminal shipment mismatch is preserved for review without blocking a later valid event',async()=>{
 const {createScannerDelivery}=require('../lib/scanner-delivery.cjs');const dir=fs.mkdtempSync(path.join(os.tmpdir(),'scanner-review-')),file=path.join(dir,'queue.json');const writes=[];
 const client=createScannerDelivery({file,targets:[{id:'local'}],request:async(t,route,body)=>{if(route==='/api/tracking')return {ok:true,rows:[]};if(route==='/api/import-pos')return {ok:true,via:'api',stale:false,rows:[{id:1,po_number:'FIXTURE',company_id:1,company_code:'KOB'}]};writes.push(body.bl_awb);return body.bl_awb==='WRONG'?{ok:true,applied:0,skipped:[{po_so:'FIXTURE',reason:'different shipment'}]}:{ok:true,applied:1};}});
 try{client.enqueue({po_so:'FIXTURE',_origin:'scan:fixture',bl_awb:'WRONG'});client.enqueue({po_so:'FIXTURE',_origin:'scan:fixture',bl_awb:'RIGHT'});const report=await client.drain();assert.equal(report.pending,0);assert.equal(report.delivered,1);assert.deepEqual(writes,['WRONG','RIGHT']);const q=JSON.parse(fs.readFileSync(file));assert.equal(q.quarantine.length,1);assert.equal(q.quarantine[0].payload.bl_awb,'WRONG');}finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('unchanged documents still permit bounded periodic arrival refresh; wrong voyages and received orders are excluded',async()=>{
 const {refreshArrivals}=require('../lib/scanner-arrival-refresh.cjs');const rows=[{po_so:'P',company:'KOB',vessel:'FIXTURE',voyage:'1S',dest:'BANGKOK',etsCheckedAt:'2026-01-01'}, {po_so:'DONE',vessel:'FIXTURE',voyage:'1S',dest:'BANGKOK'}],orders=[{po_number:'P',company_code:'KOB',receipt_status:'pending'},{po_number:'DONE',receipt_status:'full'}];
 const saved=[];let calls=0;const args={rows,orders,now:Date.parse('2026-12-18'),lookup:async()=>{calls++;return {status:'found',eta:'2026-12-17',matchedVoyage:'1S'};},enqueue:p=>saved.push(p)};
 const report=await refreshArrivals(args);assert.equal(report.checked,1);assert.equal(calls,1);assert.equal(saved[0].etsActualArrivalDate,'2026-12-17');assert.equal(saved[0].stage,undefined);
 await refreshArrivals({...args,lookup:async()=>({status:'found',eta:'2026-12-17',matchedVoyage:'OTHER'})});assert.equal(saved.length,1);
 await refreshArrivals({...args,rows:[{...rows[0],etsCheckedAt:'2026-12-18T00:00:00Z'}]});assert.equal(calls,1,'TTL prevents rechecking the same sailing every scan');
});
test('manual protection cannot hide a conflicting scanner identity before the guard sees it',()=>{
 const {prepareDelivery}=require('../lib/scanner-delivery.cjs');assert.throws(()=>prepareDelivery({po_so:'P',_origin:'scan:fixture',bl_awb:'OTHER',vessel:'OTHER SHIP'},[{po_so:'P',bl_awb:'MANUAL',_src:{bl_awb:'manual'}}],[{po_number:'P',id:1,company_id:1,company_code:'KOB'}]),e=>e.code==='SCANNER_SHIPMENT_MISMATCH');
});
