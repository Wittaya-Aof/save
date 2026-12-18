'use strict';
const {companyOf}=require('./shipment-identity.cjs');
function fail(){const e=Error('ตรวจสอบการจัดสรรสินค้าของชิปเมนต์นี้ก่อน — ข้อมูล PO หรือจำนวนที่แบ่งส่งไม่ตรงกัน');e.code='SHIPMENT_ALLOCATION_CONFLICT';throw e;}
const finite=(n,min=0)=>typeof n==='number'&&Number.isFinite(n)&&n>=min;
function validateAllocation(a){
 if(!a||a.version!==1||typeof a.basePo!=='string'||!a.basePo.trim()||![1,2].includes(a.companyId)||!Number.isSafeInteger(a.orderId)||a.orderId<1||!Array.isArray(a.lines)||!a.lines.length)fail();
 const seen=new Set();for(const x of a.lines){if(!Number.isSafeInteger(x.lineId)||x.lineId<1||seen.has(x.lineId)||!finite(x.qty)||!finite(x.freeQty)||x.qty+x.freeQty<=0||!finite(x.poQty)||!finite(x.unitPrice)||x.qty>x.poQty)fail();seen.add(x.lineId);}return a;
}
function projectShipmentLines(rows,tracking,{shipmentId,po,board,companyId,orderId}){
 if(!shipmentId)return {rows};
 const selected=tracking.filter(r=>r._shipmentId===shipmentId);if(selected.length!==1)fail();const s=selected[0],parent=s._splitBase||s.po_so;
 const bound=s.odooOrderId??s.poRefs?.find(r=>r.poNumber===parent)?.odooOrderId;
 if(parent!==po||(s._board||'import')!==board||companyOf(s)!==companyId||(bound!=null&&orderId!=null&&Number(bound)!==orderId))fail();
 const family=tracking.filter(r=>(r._board||'import')===board&&companyOf(r)===companyId&&(r._splitBase||r.po_so)===po),lots=family.filter(r=>r._synthetic&&r._splitBase===po);
 if(!lots.some(r=>r.shipmentAllocation))return {rows};
 if(!orderId||lots.some(r=>!r.shipmentAllocation))fail();
 for(const line of rows)if(!Number.isFinite(Number(line.qty))||Number(line.qty)<0||!Number.isFinite(Number(line.price_unit))||Number(line.price_unit)<0)fail();
 const byId=new Map(rows.map(r=>[Number(r.id),r])),totals=new Map(),money=new Map();
 for(const lot of lots){const a=validateAllocation(lot.shipmentAllocation);if(a.basePo!==po||a.companyId!==companyId||a.orderId!==orderId)fail();for(const x of a.lines){const line=byId.get(x.lineId);if(!line||Number(line.qty)!==x.poQty||Math.abs(Number(line.price_unit)-x.unitPrice)>1e-8)fail();const used=(totals.get(x.lineId)||0)+x.qty;if(used>Number(line.qty)+1e-8)fail();totals.set(x.lineId,used);const allocated=money.get(x.lineId)||{price_subtotal:0,price_total:0};for(const key of ['price_subtotal','price_total']){const amount=Number(line[key]);if(!Number.isFinite(amount)||amount<0)fail();allocated[key]+=Number(line.qty)>0?Math.round(amount*x.qty/Number(line.qty)*100):0;if(allocated[key]>Math.round(amount*100))fail();}money.set(x.lineId,allocated);}}
 const allocation=s._synthetic?validateAllocation(s.shipmentAllocation):null,own=new Map((allocation?.lines||[]).map(x=>[x.lineId,x]));let paidQty=0,freeQty=0;const output=[];
 for(const line of rows){const x=own.get(Number(line.id)),qty=allocation?(x?.qty||0):Number(line.qty)-(totals.get(Number(line.id))||0);if(qty>1e-8){const fraction=Number(line.qty)>0?qty/Number(line.qty):0;output.push({...line,qty,price_subtotal:(allocation?Math.round(Number(line.price_subtotal)*fraction*100):Math.round(Number(line.price_subtotal)*100)-(money.get(Number(line.id))?.price_subtotal||0))/100,price_total:(allocation?Math.round(Number(line.price_total)*fraction*100):Math.round(Number(line.price_total)*100)-(money.get(Number(line.id))?.price_total||0))/100,qty_fulfilled:null,qty_invoiced:null,_shipmentAllocation:allocation?'shipment':'remainder'});paidQty+=qty;}if(allocation&&x?.freeQty>0){output.push({...line,id:String(line.id)+':foc:'+shipmentId,product_name:'FOC — '+line.product_name,qty:x.freeQty,price_unit:0,price_subtotal:0,price_total:0,qty_fulfilled:null,qty_invoiced:null,_freeOfCharge:true,_shipmentAllocation:'shipment'});freeQty+=x.freeQty;}}
 return {rows:output,allocation:{kind:allocation?'shipment':'remainder',paidQty,freeQty}};
}
module.exports={projectShipmentLines,validateAllocation};
