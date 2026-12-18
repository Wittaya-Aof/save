'use strict';
const {configuredSenders}=require('./forwarder-departures.cjs');
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function failure(code){const e=Error(code);e.code=code;return e;}
function graphConfig(env){
 const tenant=env.FORWARDER_GRAPH_TENANT_ID||'',client=env.FORWARDER_GRAPH_CLIENT_ID||'',secret=env.FORWARDER_GRAPH_CLIENT_SECRET||'',mailbox=String(env.FORWARDER_GRAPH_MAILBOX||'').toLowerCase(),expiry=env.FORWARDER_GRAPH_SECRET_EXPIRES_ON||'',senders=configuredSenders(env.FORWARDER_EMAIL_SENDERS);
 if(!UUID.test(tenant)||!UUID.test(client)||!secret||!/^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(mailbox)||!/^\d{4}-\d{2}-\d{2}$/.test(expiry)||!Number.isFinite(Date.parse(expiry))||new Date(expiry).toISOString().slice(0,10)!==expiry||!senders.length)throw failure('GRAPH_CONFIGURATION_MISSING');
 return {tenant,client,secret,mailbox,expiry,senders};
}
function createForwarderGraph(env,{fetchImpl=fetch,now=()=>Date.now(),sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 const c=graphConfig(env),resource='/v1.0/users/'+encodeURIComponent(c.mailbox)+'/messages';let cached=null,tokenPending=null;
 async function token(){
  if(Date.parse(c.expiry+'T00:00:00Z')<=now())throw failure('GRAPH_SECRET_EXPIRED');
  if(cached&&cached.until>now())return cached.value;
  if(tokenPending)return tokenPending;
  tokenPending=(async()=>{let r;try{r=await fetchImpl('https://login.microsoftonline.com/'+c.tenant+'/oauth2/v2.0/token',{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:c.client,client_secret:c.secret,scope:'https://graph.microsoft.com/.default',grant_type:'client_credentials'}).toString()});}catch{throw failure('GRAPH_TOKEN_UNAVAILABLE');}
   if(!r.ok)throw failure('GRAPH_TOKEN_REJECTED');let j;try{j=await r.json();}catch{throw failure('GRAPH_TOKEN_INVALID');}
   if(typeof j.access_token!=='string'||!j.access_token||!Number.isFinite(Number(j.expires_in))||Number(j.expires_in)<=60)throw failure('GRAPH_TOKEN_INVALID');cached={value:j.access_token,until:now()+(Math.min(Number(j.expires_in),3600)-60)*1000};return cached.value;})();
  try{return await tokenPending;}finally{tokenPending=null;}
 }
 function allowed(url){let u;try{u=new URL(url);}catch{throw failure('GRAPH_UNSAFE_PAGE');}if(u.origin!=='https://graph.microsoft.com'||u.username||u.password||u.hash||decodeURIComponent(u.pathname).toLowerCase()!==decodeURIComponent(resource).toLowerCase())throw failure('GRAPH_UNSAFE_PAGE');return u.href;}
 async function page(url){
  url=allowed(url);let refreshed=false;
  for(let attempt=0;attempt<4;attempt++){
   const access=await token();let r;try{r=await fetchImpl(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(45000),headers:{authorization:'Bearer '+access,Prefer:'outlook.body-content-type="text", IdType="ImmutableId"'}});}catch{throw failure('GRAPH_READ_UNAVAILABLE');}
   if(r.status===401&&!refreshed){cached=null;refreshed=true;continue;}
   if([429,502,503,504].includes(r.status)&&attempt<3){const raw=r.headers?.get('retry-after'),seconds=Number(raw),ms=raw&&Number.isFinite(seconds)?seconds*1000:raw?Date.parse(raw)-now():1000*(attempt+1);if(!Number.isFinite(ms)||ms>30000)throw failure('GRAPH_RETRY_LATER');await sleep(Math.max(0,ms));continue;}
   if(!r.ok)throw failure(r.status===403?'GRAPH_MAILBOX_ACCESS_DENIED':r.status===401?'GRAPH_AUTH_REJECTED':'GRAPH_READ_HTTP_ERROR');
   let j;try{j=await r.json();}catch{throw failure('GRAPH_PAGE_INVALID');}if(!Array.isArray(j.value)||j.value.some(m=>!m||typeof m!=='object'||typeof m.id!=='string'||(!m.body&&!m.uniqueBody)))throw failure('GRAPH_PAGE_INVALID');return j;
  }throw failure('GRAPH_RETRIES_EXHAUSTED');
 }
 async function readWindow({from,to}){
  const a=Date.parse(from),b=Date.parse(to);if(!Number.isFinite(a)||!Number.isFinite(b)||a>=b||b-a>8*86400000||b>now()+300000)throw failure('GRAPH_WINDOW_INVALID');
  const url=new URL('https://graph.microsoft.com'+resource);url.searchParams.set('$filter','receivedDateTime ge '+from+' and receivedDateTime le '+to+' and ('+c.senders.map(s=>"from/emailAddress/address eq '"+s.replace(/'/g,"''")+"'").join(' or ')+')');url.searchParams.set('$orderby','receivedDateTime asc');url.searchParams.set('$top','50');url.searchParams.set('$select','id,internetMessageId,isDraft,sentDateTime,receivedDateTime,subject,from,sender,body,uniqueBody,webLink,conversationId');
  const seen=new Set(),messages=[];let next=url.href;
  while(next){next=allowed(next);if(seen.has(next)||seen.size>=100)throw failure('GRAPH_PAGINATION_LOOP');seen.add(next);const j=await page(next);messages.push(...j.value.map(m=>({...m,body:m.uniqueBody||m.body})));if(messages.length>500)throw failure('GRAPH_WINDOW_TOO_LARGE');if(j['@odata.nextLink']!=null&&(typeof j['@odata.nextLink']!=='string'||!j['@odata.nextLink']))throw failure('GRAPH_PAGE_INVALID');next=j['@odata.nextLink']||null;}
  return {from,to,complete:true,messages};
 }
 return {readWindow};
}
module.exports={createForwarderGraph,graphConfig};
