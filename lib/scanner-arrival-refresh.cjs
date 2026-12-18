'use strict';
const {normalizeEtsResult}=require('./shipment-rules.cjs');
const isoDate=v=>/^\d{4}-\d\d-\d\d$/.test(String(v||''))&&Number.isFinite(Date.parse(v));
async function refreshArrivals({rows,orders,lookup,enqueue,now=Date.now(),max=5,ttl=6*3600000}){
 const portFor=r=>r.etsPortCode||(/LAEM|แหลมฉบัง/i.test(r.dest||r.portOfDischarge||'')?'2801':/BANGKOK|กรุงเทพ|\bPAT\b/i.test(r.dest||r.portOfDischarge||'')?'0119':null);
 const candidates=rows.filter(r=>{
  const base=r._splitBase||String(r.po_so||'').replace(/\s*\(\d+\)$/,'').trim(),matches=orders.filter(o=>o.po_number===base&&(!r.company||r.company===o.company_code));
  return (r._board||'import')==='import'&&matches.length===1&&matches[0].receipt_status!=='full'&&r.stage!=='received'&&r.mode!=='air'&&r.mode!=='courier'&&r.vessel&&r.voyage&&/^\d{4}$/.test(portFor(r)||'')&&!isoDate(r.etsActualArrivalDate)&&(!Number.isFinite(Date.parse(r.etsCheckedAt))||now-Date.parse(r.etsCheckedAt)>=ttl);
 }).sort((a,b)=>(Date.parse(a.etsCheckedAt)||0)-(Date.parse(b.etsCheckedAt)||0));
 const report={eligible:candidates.length,checked:0,found:0,failed:0};
 for(const r of candidates.slice(0,max)){
  const port=portFor(r);
  try{const result=await lookup(r,port);const fields=normalizeEtsResult(result,new Date(now).toISOString());
   // The browser adapter must confirm the requested voyage, never an arbitrary vessel arrival.
   if(fields.etsStatus==='found'&&String(result.matchedVoyage||'').toUpperCase().replace(/\W/g,'')!==String(r.voyage).toUpperCase().replace(/\W/g,'')){report.failed++;continue;}
   enqueue({po_so:r.po_so,company:r.company,_origin:'scan:periodic-arrival',vessel:r.vessel,voyage:r.voyage,...(r.bl_awb?{bl_awb:r.bl_awb}:{}),...(r.etd?{etd:r.etd}:{}),etsPortCode:port,...fields});report.checked++;if(fields.etsStatus==='found')report.found++;
  }catch{report.failed++;}
 }return report;
}
module.exports={refreshArrivals};
