#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createMailWatch}=require('../lib/forwarder-mail-watch.cjs'),{configuredSenders}=require('../lib/forwarder-departures.cjs');
(async()=>{const args=process.argv.slice(2),mode=args[0],rootAt=args.indexOf('--root'),root=path.resolve(rootAt>=0?args[rootAt+1]:path.join(__dirname,'..')),env={...process.env};
 if(!['window','status','preview','apply','retry'].includes(mode))throw Error('Use window, status, preview FILE, apply FILE or retry');require('../lib/config-env.cjs').loadProjectEnv(root,env);
 const senders=configuredSenders(env.FORWARDER_EMAIL_SENDERS);if(!senders.length)throw Error('FORWARDER_EMAIL_SENDERS is not configured');
 const targets=['http://127.0.0.1:3002','https://control.import-export.cloud'];
 const watch=createMailWatch({dir:path.join(root,'data','ops','forwarder-mail-watch'),targets,request:async(target,body)=>{const r=await fetch(target+'/api/forwarder-departures',{method:'POST',redirect:'error',headers:{authorization:'Basic '+Buffer.from((env.APP_USER||'admin')+':'+env.APP_PASSWORD).toString('base64'),'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(120000)});const j=await r.json();if(!r.ok||!j.ok)throw Error('Mail target rejected window (HTTP '+r.status+')');return j;}});
 if(mode==='status'){console.log(JSON.stringify(watch.status()));return;}
 if(mode==='window'){const window=watch.window();console.log(JSON.stringify({...window,senders,...(!window.pending?{filter:'receivedDateTime ge '+window.from+' and receivedDateTime le '+window.to+' and ('+senders.map(s=>"from/emailAddress/address eq '"+s.replace(/'/g,"''")+"'").join(' or ')+')',orderBy:'receivedDateTime asc'}:{})}));return;}
 const input=mode==='retry'?null:JSON.parse(fs.readFileSync(path.resolve(args[1]),'utf8').replace(/^\uFEFF/,''));console.log(JSON.stringify(await watch.deliver(input,{preview:mode==='preview',retry:mode==='retry'})));
})().catch(e=>{console.error(e.message);process.exitCode=1});
