#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createForwarderGraph}=require('../lib/forwarder-graph.cjs');
(async()=>{const args=process.argv.slice(2),at=args.indexOf('--credentials'),rootAt=args.indexOf('--root'),root=path.resolve(rootAt>=0?args[rootAt+1]:path.join(__dirname,'..')),env={...process.env};require('../lib/config-env.cjs').loadProjectEnv(root,env);
 if(at>=0){const allowed=new Set(['FORWARDER_GRAPH_TENANT_ID','FORWARDER_GRAPH_CLIENT_ID','FORWARDER_GRAPH_CLIENT_SECRET','FORWARDER_GRAPH_SECRET_EXPIRES_ON','FORWARDER_GRAPH_MAILBOX']);for(const line of fs.readFileSync(path.resolve(args[at+1]),'utf8').replace(/^\uFEFF/,'').split(/\r?\n/)){const m=line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);if(m&&allowed.has(m[1]))env[m[1]]=m[2];}}
 const to=new Date().toISOString(),from=new Date(Date.now()-7*86400000).toISOString(),window=await createForwarderGraph(env).readWindow({from,to});console.log(JSON.stringify({ok:true,source:'microsoft-graph-app-only',complete:window.complete,from,to,messages:window.messages.length,withBody:window.messages.filter(m=>typeof m.body?.content==='string').length,readOnly:true,noBusinessWrites:true}));
})().catch(e=>{console.error(e.code||'GRAPH_PREFLIGHT_FAILED');process.exitCode=1});
