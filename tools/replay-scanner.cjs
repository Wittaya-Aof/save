'use strict';
// Replays extracted scanner facts, never a replace-all tracking snapshot or manual stages.
const fs=require('node:fs'),path=require('node:path');
const {loadProjectEnv}=require('../lib/config-env.cjs');
const {FIELDS,prepareDelivery,configuredDelivery}=require('../lib/scanner-delivery.cjs');
const {autoStage,stageWriteNeeded}=require('../lib/shipment-rules.cjs');
async function replay({source,root=path.resolve(__dirname,'..'),apply=false,env=process.env}){
 loadProjectEnv(root,env);
 const records=JSON.parse(fs.readFileSync(source,'utf8'));if(!Array.isArray(records))throw Error('Invalid scanner replay source');
 const client=configuredDelivery(root,env),rows=await client.tracking();
 const primary=(env.SHIPMENT_TRACKING_URLS||'http://127.0.0.1:3002').split(',')[0];
 const response=await fetch(primary+'/api/import-pos?force=1',{redirect:'error',signal:AbortSignal.timeout(90000),headers:{authorization:'Basic '+Buffer.from((env.APP_USER||'admin')+':'+env.APP_PASSWORD).toString('base64')}});
 const orders=await response.json();if(!response.ok||!orders.ok||orders.via!=='api'||orders.stale!==false)throw Error('Fresh Odoo identity required');
 const plan=[],skipped=[];
 for(const record of records){
  if((record._board||'import')!=='import')continue;
  const payload={po_so:record.po_so};
  for(const k of FIELDS)if(/^scan:/.test(record._src?.[k]||'')&&record[k]!=null&&record[k]!==''){payload[k]=record[k];payload._origin=record._src[k].replace(/@\d{4}-\d\d-\d\dT.*$/,'');}
  if(!payload._origin)continue;
  try{
   const prepared=prepareDelivery(payload,rows,orders.rows),before=rows.find(r=>r.po_so===record.po_so&&(r._board||'import')==='import');
   const effective={...before,...prepared};
   const proposed=autoStage({mode:effective.mode,blNumber:effective.bl_awb||effective.bl,vessel:effective.vessel,voyage:effective.voyage,portOfLoading:effective.origin,portOfDischarge:effective.dest,etd:effective.etd,etsActualArrivalDate:effective.etsActualArrivalDate});
   const stage=before?._stageManual?null:stageWriteNeeded(before?.stage,proposed);
   const fields=FIELDS.filter(k=>prepared[k]!=null&&JSON.stringify(prepared[k])!==JSON.stringify(before?.[k]));
   if(!before||fields.length||stage){plan.push({po:record.po_so,fields,stage,created:!before});if(apply)client.enqueue(payload);}
  }catch{skipped.push(record.po_so);}
 }
 const delivery=apply?await client.drain():null;
 return {mode:apply?'apply':'plan',plan,skipped,delivery};
}
if(require.main===module){const args=process.argv.slice(2),source=args[args.indexOf('--source')+1];if(!args.includes('--source')||!source)throw Error('Provide private --source snapshot');replay({source,apply:args.includes('--apply')}).then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('Scanner replay failed; no raw credentials or source payload printed.');process.exitCode=1;});}
module.exports={replay};
