'use strict';
const crypto=require('node:crypto'),{companyOf}=require('./shipment-identity.cjs'),{stageRank}=require('./shipment-rules.cjs');
const DAY=86400000,empty=v=>v==null||v==='',norm=v=>String(v||'').toUpperCase().replace(/[^A-Z0-9]/g,''),hash=v=>crypto.createHash('sha256').update(v).digest('hex');
function directText(input){
 let s=String(input||'').replace(/<!--[\s\S]*?-->/g,'');
 // Stop at reply/forward containers BEFORE stripping HTML. Never borrow an old confirmation.
 s=s.split(/<blockquote\b|<[^>]+(?:id\s*=\s*["']?(?:divRplyFwdMsg|appendonsend)|class\s*=\s*["'][^"']*(?:gmail_quote|yahoo_quoted))/i)[0];
 s=s.replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi,'').replace(/<br\s*\/?\s*>|<\/(?:p|div|tr|li|h[1-6])\s*>/gi,'\n').replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/&lt;/gi,'<').replace(/&gt;/gi,'>');
 s=s.split(/\n\s*(?:\*\*)?(?:From\s*:|Sent\s*:|จาก\s*:)|\n\s*>|[-_]{4,}\s*(?:Original|Forwarded)|\nOn [^\n]+wrote\s*:|Begin forwarded message\s*:/i)[0];
 return s.replace(/\r/g,'').replace(/\*\*/g,'').trim();
}
function address(v){return String(v?.emailAddress?.address||'').trim().toLowerCase();}
function configuredSenders(value){return [...new Set(String(value||'').split(',').map(s=>s.trim().toLowerCase()).filter(s=>/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(s)))];}
const months={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
const DATE='(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}\\s*[/.-]\\s*\\d{1,2}(?:\\s*[/.-]\\s*\\d{4})?|\\d{1,2}\\s*[-/ ]\\s*(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*(?:[ ,/-]+\\d{4})?|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[ .-]+\\d{1,2}(?:[ ,/-]+\\d{4})?)';
function actualDate(text,sent){
 let d,m,y,s=text.trim(),a;
 if((a=s.match(/^(\d{4})-(\d{2})-(\d{2})$/))){[,y,m,d]=a;}
 else if((a=s.match(/^(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*(\d{4}))?$/))){[,d,m,y]=a;if(+d<=12&&+m<=12&&+d!==+m)return null;}
 else if((a=s.match(/^(\d{1,2})\s*[-/ ]\s*([a-z]+)(?:[ ,/-]+(\d{4}))?$/i))){d=a[1];m=months[a[2].slice(0,3).toLowerCase()];y=a[3];}
 else if((a=s.match(/^([a-z]+)[ .-]+(\d{1,2})(?:[ ,/-]+(\d{4}))?$/i))){d=a[2];m=months[a[1].slice(0,3).toLowerCase()];y=a[3];}else return null;
 const localSent=new Date(Date.parse(sent)+7*3600000),sentDay=localSent.toISOString().slice(0,10),years=y?[+y]:[localSent.getUTCFullYear(),localSent.getUTCFullYear()-1];
 for(const year of years){const iso=year+'-'+String(+m).padStart(2,'0')+'-'+String(+d).padStart(2,'0'),ms=Date.parse(iso+'T00:00:00Z');if(Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===iso&&iso<=sentDay&&(Date.parse(sentDay)-ms)<=60*DAY)return iso;}return null;
}
function confirmation(body,sent){
 const dates=[];const patterns=[new RegExp('\\bATD\\s*[:=]\\s*('+DATE+')','gi'),new RegExp('\\b(?:already\\s+)?(?:departed|sailed)\\b[^\\n.!?]{0,65}?\\bon\\s*('+DATE+')','gi'),new RegExp('\\bconfirm(?:ed)?\\b[^\\n.!?]{0,35}?(?:sailing|on\\s*board|onboard)\\s+date\\s+(?:is|to|:)\\s*('+DATE+')','gi'),new RegExp('\\b(?:confirmed|confirm)\\b[^\\n.!?]{0,35}?\\bOBD\\s+(?:on|:)\\s*('+DATE+')','gi'),new RegExp('ยืนยัน[^\\n]{0,15}เรือออก(?:จริง|แล้ว)?(?:วันที่|วัน|\\s|:)*('+DATE+')','gi')];
 for(const line of body.split('\n')){if(/\?|\bor\b|หรือ|\b(?:draft|estimate[ds]?|scheduled|provisional|will|tomorrow|expected|tentative|await|awaiting|please\s+(?:confirm|advise|check)|can\s+you\s+confirm|not\s+(?:yet\s+)?(?:departed|sailed|confirmed)|no\s+(?:ATD|actual))\b|คาดว่า|ยังไม่|รอยืนยัน|จะออก|สอบถาม|ยกเลิก/i.test(line))continue;for(const re of patterns)for(const a of line.matchAll(re)){const date=actualDate(a[1],sent);if(date)dates.push({date,quote:line.trim().slice(0,500)});}}
 const unique=[...new Set(dates.map(x=>x.date))];return unique.length===1?dates.find(x=>x.date===unique[0]):null;
}
const token=(s,value)=>new RegExp('(?:^|[^A-Z0-9])'+String(value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?=$|[^A-Z0-9])','i').test(s);
function parseMessage(m,senders,{from,to,now}){
 if(!m||m.isDraft!==false)return {reason:'draft-or-unknown-draft-state'};
 const sender=address(m.sender)||address(m.from_recipient||m.from),fromAddress=address(m.from_recipient||m.from)||sender;
 if(!senders.includes(sender)||sender!==fromAddress)return {reason:'untrusted-or-delegated-sender'};
 const sent=m.sentDateTime,received=m.receivedDateTime,ms=Date.parse(sent),rm=Date.parse(received);
 if(!Number.isFinite(ms)||!Number.isFinite(rm)||ms>+now+300000||ms>rm+300000||rm<Date.parse(from)||rm>Date.parse(to))return {reason:'invalid-or-outside-window-time'};
 const body=directText(m.body?.content),subject=String(m.subject||''),text=subject+'\n'+body;
 if(!m.id||!m.internetMessageId||!body||body.length>50000||/\.\.\.\s*\(truncated\)/i.test(body))return {reason:'incomplete-message',subject,sent};
 let url;try{url=new URL(m.web_link||m.webLink||'');if(url.protocol!=='https:'||!['outlook.office.com','outlook.office365.com','outlook.live.com'].includes(url.hostname))throw Error();}catch{return {reason:'missing-source-link',subject,sent};}
 const pos=[...new Set(text.toUpperCase().match(/(?<![A-Z0-9])(?:KOB|BTV)PO\d{4}-\d{4,6}(?![A-Z0-9])/g)||[])];
 if(pos.length!==1)return {reason:'missing-or-multiple-pos'};
 const base={id:m.id,internetId:m.internetMessageId,po:pos[0],sender,sent,received,body,subject,text,url:url.href,key:hash(m.internetMessageId)};
 base.retraction=/\b(?:ignore|disregard|cancel(?:led)?|incorrect|postponed|reschedul\w*|not\s+(?:yet\s+)?(?:departed|sailed)|retract|blank\s+sailing)\b|revised[^\n]{0,30}(?:ETD|sailing|departure)|(?:ETD|sailing|departure)[^\n]{0,30}revised|ยกเลิก|ยังไม่ออก|แจ้งผิด|เลื่อนเรือ/i.test(body);
 base.confirmation=confirmation(body,sent);return base;
}
function prepareBatch(input,{rows,orders,senders,now=new Date()}){
 if(!senders?.length)throw Error('Forwarder email senders are not configured');
 if(input?.complete!==true)throw Error('A complete mailbox window is required');
 const from=Date.parse(input.from),to=Date.parse(input.to);
 if(!Number.isFinite(from)||!Number.isFinite(to)||from>=to||to>+now+300000||to-from>8*DAY||!Array.isArray(input.messages)||input.messages.length>500)throw Error('Invalid mailbox window');
 const held=[],parsed=[],uncertain=[],seen=new Map();
 for(const m of input.messages){const p=parseMessage(m,senders,{from:input.from,to:input.to,now});if(p.reason){held.push({id:String(m?.id||'').slice(0,250),reason:p.reason});if(p.subject&&p.sent)uncertain.push(p);continue;}const digest=hash(JSON.stringify([p.sender,p.sent,p.subject,p.body]));if(seen.has(p.key)){if(seen.get(p.key)!==digest)throw Error('Conflicting copies of one Internet Message ID');continue;}seen.set(p.key,digest);parsed.push(p);}
 const proposals=new Map();let verifiedMessages=0;
 for(const p of parsed){if(!p.confirmation){held.push({id:p.id,reason:p.retraction?'retraction-needs-review':'no-explicit-actual-departure'});continue;}
 if(uncertain.some(q=>q.sent>=p.sent&&token(q.subject,p.po))){held.push({id:p.id,reason:'newer-incomplete-message-needs-review'});continue;}
 const company=p.po.startsWith('KOB')?1:2,order=orders.filter(o=>o.po_number===p.po&&+o.company_id===company);
 if(order.length!==1||order[0].receipt_status==='full'){held.push({id:p.id,reason:'unavailable-ambiguous-or-received-order'});continue;}
 const candidates=rows.map((r,index)=>({r,index})).filter(({r})=>(r._board||'import')==='import'&&companyOf(r)===company&&(r.po_so===p.po||r._splitBase===p.po||r.poRefs?.some(ref=>ref.poNumber===p.po&&+ref.companyId===company))&&r.odooOrderId===order[0].id&&r._shipmentId&&norm(r.bl_awb).length>=6&&/\d/.test(r.bl_awb)&&token(p.text,r.bl_awb));
 if(candidates.length!==1){held.push({id:p.id,reason:'exact-po-bl-shipment-not-unique'});continue;}const {r,index}=candidates[0];
 const explicit=[...p.text.matchAll(/(?<![A-Z0-9])(?:B\s*\/\s*L|HBL|HB\/L|BL)\s*(?:NO\.?\s*)?[:：=]\s*([A-Z0-9][A-Z0-9/-]{5,35})/gi)].map(x=>norm(x[1]));
 const v=p.body.match(/(?:VESSEL|VSL)\s*[:：]\s*([A-Z0-9 -]+?)\s+(?:V\.?|VOY(?:AGE)?\s*[:：]?)\s*([A-Z0-9/-]+)/i);
 const containers=[...p.body.matchAll(/(?:CONTAINER|CTNR|CNTR)\s*(?:NO\.?)?\s*[:：]\s*([A-Z]{4}\d{7})/gi)].map(x=>norm(x[1])),knownContainers=String(r.container||'').toUpperCase().match(/[A-Z]{4}\d{7}/g)||[];
 if(!explicit.length||explicit.some(x=>x!==norm(r.bl_awb))||(containers.length&&knownContainers.length&&containers.some(x=>!knownContainers.includes(x)))||(v&&((r.vessel&&norm(v[1])!==norm(r.vessel))||(r.voyage&&norm(v[2])!==norm(r.voyage))))){held.push({id:p.id,reason:'missing-or-contradictory-shipment-identifiers'});continue;}
 const related=parsed.filter(q=>q.po===p.po&&(token(q.text,r.bl_awb)||(q.retraction&&q.sent>=p.sent)||(q.subject===p.subject&&q.sent>=p.sent)));
 if(related.some(q=>q.retraction&&q.sent>=p.sent)||related.some(q=>q.confirmation&&q.confirmation.date!==p.confirmation.date&&token(q.text,r.bl_awb))){held.push({id:p.id,reason:'retraction-or-conflicting-actual-date'});continue;}
 if((!empty(r.atd)&&r.atd!==p.confirmation.date)||(/^manual/.test(r._src?.atd||'')&&r.atd!==p.confirmation.date)){held.push({id:p.id,reason:'existing-or-manual-atd-protected'});continue;}
 const rank=stageRank(r.stage);if(r.stage&&rank<0){held.push({id:p.id,reason:'unknown-stage-protected'});continue;}
 verifiedMessages++;const patch={};if(empty(r.atd)&&!/^manual/.test(r._src?.atd||''))patch.atd=p.confirmation.date;
 if(rank<1&&!r._stageManual&&!/^manual/.test(r._src?.stage||''))patch.stage='etd';
 if(!Object.keys(patch).length)continue;
 if(!r.departureEvidence&&!/^manual/.test(r._src?.departureEvidence||''))patch.departureEvidence={type:'forwarder-email',messageId:p.id,internetMessageId:p.internetId,sender:p.sender,sent:p.sent,url:p.url,atd:p.confirmation.date,quote:p.confirmation.quote,sha256:p.key};
 const old=proposals.get(r._shipmentId);if(old&&old.atd!==p.confirmation.date){held.push({id:p.id,reason:'batch-conflict'});proposals.delete(r._shipmentId);continue;}
 proposals.set(r._shipmentId,{index,shipmentId:r._shipmentId,po:r.po_so,patch,atd:p.confirmation.date,evidenceHash:p.key});
 }
 return {updates:[...proposals.values()],held,scanned:input.messages.length,uniqueMessages:parsed.length,verifiedMessages};
}
module.exports={directText,actualDate,confirmation,configuredSenders,prepareBatch};
