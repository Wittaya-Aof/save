'use strict';
// Transport fields must come from transport documents, not invoices or addresses.
function transportSections(text){
 const parts=String(text||'').split(/=== FILE: ([^\n]*?) ===/i),out=[];
 if(parts.length===1)return /BILL[S]?\s+OF\s+LADING|AIR\s*WAYBILL/i.test(text)?[text]:[];
 for(let i=1;i<parts.length;i+=2){const name=parts[i],body=parts[i+1]||'';
  const named=/(?:\b(?:HBL|MBL|BL|AWB)\b|BILL.*LADING|AIR.*WAYBILL|\bH\.PDF$)/i.test(name);
  const score=named?100:/BILL[S]?\s+OF\s+LADING|AIR\s*WAYBILL/i.test(body)?10:0;
  if(score)out.push({score,body});
 }const max=Math.max(0,...out.map(x=>x.score));return out.filter(x=>x.score===max).map(x=>x.body);
}
function billNumber(text){
 const found=[];
 for(const section of transportSections(text)){
  const upper=section.toUpperCase();
  const labelled=upper.match(/\b(?:B\s*\/\s*L|BILL\s+OF\s+LADING)\s*(?:NO\.?|NUMBER|#)\s*[:.\-]?\s*([A-Z0-9][A-Z0-9\-]{5,30})\b/);
  const ids=labelled?[labelled[1]]:[...upper.slice(0,1600).matchAll(/\b[A-Z]{2,12}\d{5,}[A-Z0-9\-]*\b/g)].map(m=>m[0]).filter(v=>!/^KOBPO|^BTVPO|^KOBSO|^BTVSO/.test(v));
  // Multiple distinct candidate references are ambiguous; do not invent a B/L.
  const unique=[...new Set(ids)];if(unique.length===1)found.push(unique[0]);
 }
 const unique=[...new Set(found)];return unique.length===1?unique[0]:null;
}
function transportText(text){const sections=transportSections(text);return sections.join('\n');}
module.exports={billNumber,transportText,transportSections};
