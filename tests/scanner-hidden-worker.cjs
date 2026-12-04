'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),os=require('node:os'),cp=require('node:child_process');
const root=path.resolve(__dirname,'..'),source=fs.readFileSync(path.join(root,'scan-shipment-docs.mjs'),'utf8').replace(/\r\n/g,'\n');
const start=source.indexOf('function extractPdfTextIsolated('),end=source.indexOf('\n}\n',start)+2;
const fn=source.slice(start,end);
function extract(execFileSync,worker='fixture-worker.cjs'){return vm.runInNewContext('('+fn+')',{execFileSync,process,PDF_WORKER:worker});}
test('PDF detection hides its child process before launching it and preserves worker limits',()=>{
 const run=extract((exe,args,options)=>{assert.equal(options.windowsHide,true,'PDF child must be hidden independently of the scheduled parent');assert.equal(exe,process.execPath);assert.deepEqual(Array.from(args),['fixture-worker.cjs','document with spaces.pdf']);assert.equal(options.timeout,20000);assert.equal(options.maxBuffer,50*1024*1024);return '{"ok":true,"text":"fixture"}';});
 assert.equal(run('document with spaces.pdf').ok,true);
});
test('hidden PDF subprocess still returns Unicode and handles worker failures',()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'scanner-hidden-')),worker=path.join(temp,'fake pdf worker.cjs');
 try{fs.writeFileSync(worker,'process.stdout.write(JSON.stringify({ok:true,text:"เอกสารทดสอบ",file:process.argv[2]}))');const result=extract(cp.execFileSync,worker)('fixture document.pdf');assert.equal(result.ok,true);assert.equal(result.text,'เอกสารทดสอบ');assert.equal(result.file,'fixture document.pdf');
 const failed=extract(()=>{throw Object.assign(Error('fixture timeout'),{killed:true});})('fixture.pdf');assert.equal(failed.ok,false);assert.equal(failed.error,'timeout/killed');
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
test('scheduled wrapper and detected PDF worker create no visible Windows window',{skip:process.platform!=='win32'},async()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'scanner desktop check-')),pidFile=path.join(temp,'pid.txt'),done=path.join(temp,'done.json'),ready=path.join(temp,'ready'),report=path.join(temp,'report.json'),observer=path.join(temp,'observe.ps1'),worker=path.join(temp,'pdf worker.cjs'),scanner=path.join(temp,'scanner.mjs');
 const literal=s=>"'"+s.replaceAll("'","''")+"'";let monitor;
 try{
  fs.writeFileSync(worker,`require('fs').writeFileSync(${JSON.stringify(pidFile)},String(process.pid));setTimeout(()=>process.stdout.write('{"ok":true,"text":"fixture"}'),1800);`);
  fs.writeFileSync(scanner,`import fs from 'node:fs';import {execFileSync} from 'node:child_process';const PDF_WORKER=${JSON.stringify(worker)};${fn};fs.writeFileSync(${JSON.stringify(done)},JSON.stringify(extractPdfTextIsolated('fixture.pdf')));`);
  fs.writeFileSync(observer,`$ErrorActionPreference='Stop'
Add-Type @'
using System; using System.Runtime.InteropServices;
public class ScannerWindows {
 public delegate bool Callback(IntPtr w, IntPtr p);
 [DllImport("user32.dll")] static extern bool EnumWindows(Callback c, IntPtr p);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint p);
 public static int Count(uint id) { int n=0; EnumWindows((w,p)=>{uint pid;GetWindowThreadProcessId(w,out pid);if(pid==id&&IsWindowVisible(w))n++;return true;},IntPtr.Zero);return n; }
}
'@
[IO.File]::WriteAllText(${literal(ready)},'ready')
$visible=0;$samples=0;$until=[DateTime]::UtcNow.AddSeconds(15)
while([DateTime]::UtcNow -lt $until){if(Test-Path -LiteralPath ${literal(pidFile)}){$workerId=[uint32][IO.File]::ReadAllText(${literal(pidFile)});$visible+=[ScannerWindows]::Count($workerId);$samples++};if(Test-Path -LiteralPath ${literal(done)}){break};Start-Sleep -Milliseconds 25}
@{visible=$visible;samples=$samples}|ConvertTo-Json -Compress|Set-Content -Encoding utf8 ${literal(report)}
`);
  monitor=cp.spawn(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-File',observer],{windowsHide:true,stdio:'ignore'});
  const pause=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<150&&!fs.existsSync(ready);i++)await pause(40);assert(fs.existsSync(ready),'desktop observer must start');
  const launch=cp.spawnSync(path.join(process.env.SystemRoot,'System32/wscript.exe'),['//B','//NoLogo',path.join(root,'tools/run-hidden-doc-scan.vbs')],{windowsHide:true,timeout:12000,env:{...process.env,IMPORT_EXPORT_NODE_EXE:process.execPath,IMPORT_EXPORT_SCAN_SCRIPT:scanner}});
  assert.equal(launch.status,0);for(let i=0;i<100&&!fs.existsSync(report);i++)await pause(40);
  const result=JSON.parse(fs.readFileSync(report,'utf8').replace(/^\uFEFF/,''));assert(result.samples>0);assert.equal(result.visible,0);assert.equal(JSON.parse(fs.readFileSync(done)).ok,true);
 }finally{if(monitor&&monitor.exitCode===null)monitor.kill();fs.rmSync(temp,{recursive:true,force:true});}
});
