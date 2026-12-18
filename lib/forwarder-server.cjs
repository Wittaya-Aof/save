'use strict';
const fs=require('node:fs'),path=require('node:path');const DAY=86400000;
const DATE_FIELDS=['lastSuccessTo','lastSuccessAt','lastAttemptAt','pendingFrom'];
const KEYS=new Set(['version',...DATE_FIELDS,'status','errorCode','scanned','verifiedMessages','applied','held']);
function validState(s){return s&&typeof s==='object'&&!Array.isArray(s)&&s.version===1&&Object.keys(s).every(k=>KEYS.has(k))&&DATE_FIELDS.every(k=>s[k]==null||typeof s[k]==='string'&&Number.isFinite(Date.parse(s[k])))&&['idle','running','ok','error'].includes(s.status)&&['scanned','verifiedMessages','applied','held'].every(k=>s[k]==null||Number.isSafeInteger(s[k])&&s[k]>=0)&&(!s.errorCode||/^[A-Z0-9_]{1,80}$/.test(s.errorCode));}
function createForwarderServer({file,env,readWindow,ingest,now=()=>new Date(),setTimer=setTimeout,clearTimer=clearTimeout,onError=()=>{},fsImpl=fs}){
 const disk=fsImpl;
 const enabled=env.FORWARDER_SERVER_ENABLED==='1',interval=Number(env.FORWARDER_SERVER_INTERVAL_SECONDS||3600)*1000;
 if(!Number.isSafeInteger(interval)||interval<300000||interval>DAY)throw Error('Invalid forwarder server interval');
 let busy=false,timer=null,stopped=true,lastError=null;
 function read(){try{const s=JSON.parse(disk.readFileSync(file,'utf8'));if(!validState(s))throw Error();return s;}catch(e){if(e.code==='ENOENT')return {version:1,status:'idle'};const x=Error('MAIL_STATE_INVALID');x.code=x.message;throw x;}}
 function save(s){if(!validState(s))throw Error('MAIL_STATE_INVALID');disk.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});for(const p of[file,file+'.tmp']){try{if(disk.lstatSync(p).isSymbolicLink())throw Error('MAIL_STATE_UNSAFE');}catch(e){if(e.code!=='ENOENT')throw e;}}const tmp=file+'.tmp';disk.writeFileSync(tmp,JSON.stringify(s,null,2),{mode:0o600});const fd=disk.openSync(tmp,'r+');try{disk.fsyncSync(fd);}finally{disk.closeSync(fd);}disk.renameSync(tmp,file);}
 function status(){let s;try{s=read();}catch{s={version:1,status:'error',errorCode:'MAIL_STATE_INVALID'};}const stale=!s.lastSuccessAt||+now()-Date.parse(s.lastSuccessAt)>interval+15*60000;return {mode:'server',enabled,intervalSeconds:interval/1000,running:busy,...s,...(lastError?{status:'error',errorCode:lastError}:{}),healthy:enabled&&!stale&&!lastError&&['ok','running'].includes(s.status)};}
 async function run({preview=false}={}){
  if(busy){const e=Error('MAIL_RUN_BUSY');e.code=e.message;throw e;}busy=true;let old;
  try{old=read();const end=+now(),start=old.lastSuccessTo?Date.parse(old.lastSuccessTo)-DAY:old.pendingFrom?Date.parse(old.pendingFrom):end-7*DAY,from=new Date(start).toISOString(),to=new Date(Math.min(end,start+7*DAY)).toISOString(),attemptAt=now().toISOString();
   if(!preview){if(!old.lastSuccessTo)old={...old,pendingFrom:from};save({...old,status:'running',lastAttemptAt:attemptAt,errorCode:undefined});}
   const window=await readWindow({from,to});if(window?.complete!==true||window.from!==from||window.to!==to||!Array.isArray(window.messages))throw Object.assign(Error('MAIL_WINDOW_INCOMPLETE'),{code:'MAIL_WINDOW_INCOMPLETE'});
   const result=await ingest({...window,dryRun:preview});if(!result?.ok||result.dryRun!==preview||(!preview&&!Number.isSafeInteger(result.applied)))throw Object.assign(Error('MAIL_INGEST_FAILED'),{code:'MAIL_INGEST_FAILED'});
   if(!preview){save({version:1,status:'ok',lastAttemptAt:attemptAt,lastSuccessTo:to,lastSuccessAt:now().toISOString(),scanned:window.messages.length,verifiedMessages:result.verifiedMessages||0,applied:result.applied,held:result.held?.length||0});lastError=null;}
   return {ok:true,preview,from,to,scanned:window.messages.length,verifiedMessages:result.verifiedMessages||0,applied:result.applied||0,held:result.held?.length||0};
  }catch(e){const code=/^[A-Z0-9_]{1,80}$/.test(e.code||'')?e.code:'MAIL_SERVER_FAILURE';if(!preview){lastError=code;try{if(old)save({...old,status:'error',lastAttemptAt:now().toISOString(),errorCode:code});}catch{lastError='MAIL_STATE_WRITE_FAILED';}}throw Object.assign(Error(code),{code});}finally{busy=false;}
 }
 function start({mutationsDisabled=false}={}){if(!enabled||mutationsDisabled||!stopped)return false;stopped=false;const tick=async()=>{try{await run();}catch(e){onError(e.code);}finally{if(!stopped){timer=setTimer(tick,interval);timer?.unref?.();}}};timer=setTimer(tick,60000);timer?.unref?.();return true;}
 function stop(){stopped=true;if(timer)clearTimer(timer);timer=null;}
 return {run,status,start,stop};
}
module.exports={createForwarderServer,validState};
