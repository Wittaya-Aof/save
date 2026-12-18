'use strict';
const fs=require('node:fs'),path=require('node:path');const DAY=86400000;
function validateEnvelope(v){
 if(v?.version!==1||v.complete!==true||!Array.isArray(v.messages)||v.messages.length>500||!Array.isArray(v.pages)||!v.pages.length)throw Error('Complete mailbox pages are required');
 let count=0,skip=0;for(let i=0;i<v.pages.length;i++){const p=v.pages[i];if(p.skip!==skip||!Number.isSafeInteger(p.count)||p.count<0||typeof p.hasMore!=='boolean')throw Error('Invalid mailbox pagination');count+=p.count;if(i===v.pages.length-1){if(p.hasMore)throw Error('Mailbox window is incomplete');}else{if(!p.hasMore||!Number.isSafeInteger(p.next)||p.next<=skip)throw Error('Mailbox cursor did not advance');skip=p.next;}}
 if(count!==v.messages.length)throw Error('Mailbox page count mismatch');
 const from=Date.parse(v.from),to=Date.parse(v.to);if(!Number.isFinite(from)||!Number.isFinite(to)||from>=to||to-from>8*DAY)throw Error('Invalid mailbox date window');return v;
}
function createMailWatch({dir,targets,request,now=()=>new Date()}){
 if(!targets?.length||new Set(targets).size!==targets.length)throw Error('Explicit unique targets are required');
 fs.mkdirSync(dir,{recursive:true,mode:0o700});const file=n=>path.join(dir,n+'.json');
 const read=(n,fallback)=>{try{return JSON.parse(fs.readFileSync(file(n),'utf8'));}catch(e){if(e.code==='ENOENT')return fallback;throw Error('Invalid mail-watch '+n);}};
 const write=(n,value)=>{const tmp=file(n)+'.tmp';fs.writeFileSync(tmp,JSON.stringify(value,null,2),{mode:0o600});const fd=fs.openSync(tmp,'r+');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(tmp,file(n));};
 function window(){if(fs.existsSync(file('pending')))return {pending:true,action:'retry'};const state=read('state',{}),end=+now(),start=state.lastSuccessTo?Date.parse(state.lastSuccessTo)-DAY:end-7*DAY;if(!Number.isFinite(start))throw Error('Invalid checkpoint');const result={version:1,from:new Date(start).toISOString(),to:new Date(Math.min(end,start+7*DAY)).toISOString()};write('requested',result);return result;}
 async function deliver(input,{preview=false,retry=false}={}){
  const lock=path.join(dir,'run.lock');let fd;try{fd=fs.openSync(lock,'wx',0o600);}catch(e){if(e.code==='EEXIST')throw Error('Mail-watch is locked; inspect the prior run before recovery');throw e;}
  try{fs.writeFileSync(fd,JSON.stringify({pid:process.pid,at:now().toISOString()}));
   let envelope;if(retry){envelope=read('pending',null);if(!envelope)throw Error('No pending mailbox window');}else{if(fs.existsSync(file('pending')))throw Error('Retry the pending mailbox window first');envelope=validateEnvelope(input);const wanted=read('requested',null);if(!wanted||wanted.from!==envelope.from||wanted.to!==envelope.to)throw Error('Mailbox window does not match the requested coverage');}
   validateEnvelope(envelope);const state=read('state',{});if(state.lastSuccessTo&&Date.parse(envelope.from)>Date.parse(state.lastSuccessTo))throw Error('Mailbox checkpoint gap');
   // Store the entire complete window before attempting either destination.
   if(!preview&&!retry)write('pending',envelope);
   const results=[];
   try{
    // Both targets must accept a dry run before either target is changed.
    for(const target of targets){const r=await request(target,{...envelope,dryRun:true});if(!r.ok||r.dryRun!==true)throw Error('Target preview failed');results.push({target,planned:r.planned,verifiedMessages:r.verifiedMessages||0,held:r.held?.length||0});}
    if(preview){const report={ok:true,preview:true,from:envelope.from,to:envelope.to,targets:results};write('preview',report);return report;}
    for(const target of targets){const r=await request(target,{...envelope,dryRun:false});if(!r.ok||r.dryRun!==false)throw Error('Target delivery failed');const result=results.find(x=>x.target===target);result.applied=r.applied;result.held=r.held?.length||0;write('last-delivery',{at:now().toISOString(),targets:results,held:r.held||[]});}
    const report={ok:true,from:envelope.from,to:envelope.to,at:now().toISOString(),targets:results};write('state',{version:1,lastSuccessTo:envelope.to,lastSuccessAt:report.at,lastAttemptAt:report.at,targets:results});fs.unlinkSync(file('pending'));write('last-run',report);return report;
   }catch(e){if(!preview){write('state',{...state,version:1,lastAttemptAt:now().toISOString(),pending:true,error:'MAIL_WINDOW_NOT_FULLY_DELIVERED'});}throw e;}
  }finally{if(fd!==undefined){fs.closeSync(fd);fs.unlinkSync(lock);}}
 }
 return {window,deliver,status:()=>({state:read('state',null),pending:fs.existsSync(file('pending')),requested:read('requested',null)})};
}
module.exports={validateEnvelope,createMailWatch};
