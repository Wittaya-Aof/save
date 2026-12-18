'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {classifyUpsert}=require('./scan-policy.cjs');
const FIELDS=Object.freeze(['etd','eta','vessel','voyage','bl_awb','container','forwarder','origin','dest','portOfLoading','portOfDischarge','mode','documentReceivedAt','etsStatus','etsActualArrivalDate','etsCheckedAt','etsMatchedVoyage','etsPortCode']);
const empty=v=>v==null||v===''||(Array.isArray(v)&&!v.length);
function prepareDelivery(payload,rows,orders){
 if(!/^scan:/.test(payload._origin||'')||!payload.po_so)throw Error('Invalid scanner event');
 const key=String(payload.po_so).trim(),base=payload._splitBase||key.replace(/\s*\(\d+\)$/,'').trim();
 const matches=orders.filter(o=>o.po_number===base);
 const company=payload.company_id??payload.companyId??(payload.company==='KOB'?1:payload.company==='BTV'?2:null);
 const scoped=matches.filter(o=>company==null||+o.company_id===+company);
 if(scoped.length!==1)throw Error('Ambiguous or unavailable Odoo PO');
 const order=scoped[0],candidates=rows.filter(r=>r.po_so===key&&(r._board||'import')==='import');
 if(candidates.length>1)throw Error('Ambiguous tracking shipment');
 const before=candidates[0];
 if(before&&before.company&&before.company!==order.company_code)throw Error('Shipment company mismatch');
 // Check the original evidence before filtering out manually protected fields.
 const norm=s=>String(s||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
 const same=(a,b)=>norm(a)&&norm(b)&&(norm(a).includes(norm(b))||norm(b).includes(norm(a)));
 const exact=(a,b)=>norm(a)&&norm(a)===norm(b);
 if(before&&!exact(before.bl_awb,payload.bl_awb)){
  const mismatch=before.vessel&&payload.vessel?!same(before.vessel,payload.vessel):before.bl_awb&&payload.bl_awb&&!same(before.bl_awb,payload.bl_awb);
  if(mismatch){const e=Error('Original scanner evidence identifies a different shipment');e.code='SCANNER_SHIPMENT_MISMATCH';throw e;}
 }
 const out={po_so:key,_board:'import',company:order.company_code,company_id:+order.company_id,odooOrderId:order.id,
  poRefs:[{poNumber:base,companyId:+order.company_id,odooOrderId:order.id}],_origin:payload._origin,_fillEmptyOnly:true};
 if(before){out._shipmentId=before._shipmentId;out._baseTs=before._ts??0;}
 if(base!==key){out._splitBase=base;out._synthetic=true;}
 const overwrite=[];
 for(const k of FIELDS){
  if(empty(payload[k]))continue;
  if(before&&/^manual/.test(before._src?.[k]||'')&&JSON.stringify(before[k])!==JSON.stringify(payload[k]))continue;
  if(before&&!empty(before[k])&&JSON.stringify(before[k])!==JSON.stringify(payload[k])){
   // A fresh scanner event may replace an older scanner value, never manual or unowned data.
   if(!/^scan:/.test(before._src?.[k]||''))continue;
   overwrite.push(k);
  }
  out[k]=payload[k];
 }
 if(overwrite.length)out._overwriteFields=overwrite;
 return out;
}
function createScannerDelivery({file,targets,request,now=()=>new Date().toISOString()}){
 if(!Array.isArray(targets)||!targets.length||new Set(targets.map(t=>t.id)).size!==targets.length)throw Error('Invalid delivery targets');
 function read(){try{const q=JSON.parse(fs.readFileSync(file,'utf8'));if(q.version!==1||!Array.isArray(q.events))throw Error();return q;}catch(e){if(e.code==='ENOENT')return {version:1,events:[]};throw Error('Invalid scanner delivery queue');}}
 function save(q){fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});const temp=file+'.tmp';fs.writeFileSync(temp,JSON.stringify(q),{mode:0o600});const fd=fs.openSync(temp,'r+');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(temp,file);}
 function enqueue(payload){const q=read(),id=crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');if(![...q.events,...(q.quarantine||[])].some(e=>e.id===id)){q.events.push({id,payload,createdAt:now(),delivered:[]});save(q);}return id;}
 async function tracking(){const j=await request(targets[0],'/api/tracking');if(!j.ok||!Array.isArray(j.rows))throw Error('Primary tracking unavailable');return j.rows;}
 async function orders(){const j=await request(targets[0],'/api/import-pos?force=1');if(!j.ok||j.via!=='api'||j.stale!==false||!Array.isArray(j.rows))throw Error('Fresh Odoo orders unavailable');return j.rows;}
 async function drain(){
  const q=read(),report={delivered:0,pending:0,quarantined:0,blocked:[]},blocked=new Set();q.quarantine=q.quarantine||[];
  function quarantine(event,target,reason){event.quarantined=event.quarantined||[];event.quarantined.push({target:target.id,reason,at:now()});save(q);report.quarantined++;}
  for(const event of q.events){for(const target of targets){
   if(event.delivered.includes(target.id)||(event.quarantined||[]).some(x=>x.target===target.id))continue;
   const stream=JSON.stringify([target.id,event.payload.po_so]);
   if(blocked.has(stream))continue;
   try{
    const [tracking,orders]=await Promise.all([request(target,'/api/tracking'),request(target,'/api/import-pos')]);
    if(!tracking.ok||!Array.isArray(tracking.rows)||!orders.ok||orders.via!=='api'||orders.stale!==false||!Array.isArray(orders.rows))throw Error('Fresh target data unavailable');
    const body=prepareDelivery(event.payload,tracking.rows,orders.rows);
    const response=await request(target,'/api/tracking/upsert',body),verdict=classifyUpsert(response,event.payload.po_so);
    if(verdict.kind==='skip'){
     quarantine(event,target,verdict.reason);continue;
    }
    if(verdict.kind!=='ok')throw Error('Target did not apply scanner event');
    event.delivered.push(target.id);save(q);report.delivered++;
   }catch(e){if(e.code==='SCANNER_SHIPMENT_MISMATCH'){quarantine(event,target,e.message);continue;}blocked.add(stream);report.blocked.push({event:event.id,target:target.id,po:event.payload.po_so});}
  }}
  q.events=q.events.filter(e=>{const finished=targets.every(t=>e.delivered.includes(t.id)||(e.quarantined||[]).some(x=>x.target===t.id));if(finished&&e.quarantined?.length&&!q.quarantine.some(x=>x.id===e.id))q.quarantine.push(e);return !finished;});save(q);report.pending=q.events.length;return report;
 }
 return {enqueue,drain,tracking,orders};
}
function configuredDelivery(root,env=process.env){
 const urls=(env.SHIPMENT_TRACKING_URLS||'http://127.0.0.1:3002').split(',').map(x=>new URL(x.trim()));
 for(const u of urls)if(u.username||u.password||u.search||u.hash||u.pathname!=='/'||!(u.protocol==='https:'||u.protocol==='http:'&&['127.0.0.1','localhost'].includes(u.hostname)))throw Error('Unsafe shipment destination');
 const targets=urls.map(u=>({id:u.origin,url:u.origin}));
 async function request(target,route,body){
  const response=await fetch(target.url+route,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(90000),headers:{authorization:'Basic '+Buffer.from((env.APP_USER||'admin')+':'+env.APP_PASSWORD).toString('base64'),'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  if(!response.ok)throw Error('Shipment target HTTP '+response.status);
  return response.json();
 }
 return createScannerDelivery({file:env.SHIPMENT_DELIVERY_QUEUE||path.join(root,'data','ops','shipment-delivery','queue.json'),targets,request});
}
module.exports={FIELDS,prepareDelivery,createScannerDelivery,configuredDelivery};
