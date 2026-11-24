'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {fixture}=require('./persistence-permissions.cjs');
(async()=>{
 const f=await fixture([{po_so:'PO-FIXTURE',company:'KOB',_board:'import',_ts:100,stage:'etd',note:'Original',bl_awb:'BL-OLD',_src:{stage:'scan:fixture'}}]);let browser;
 try{
  browser=await chromium.launch();const p=await browser.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.goto(f.base+'/login');await p.locator('#username').fill('admin');await p.locator('#password').fill('fixture-admin');await p.locator('#submit').click();await p.waitForURL(f.base+'/');
  await p.getByText('PO-FIXTURE',{exact:true}).first().click();await p.getByRole('button',{name:'แก้ไข',exact:true}).click();
  await p.locator('textarea').fill('My draft');await p.getByRole('button',{name:'สินค้าถึงคลัง',exact:true}).last().click();
  const row=(await f.request('/api/tracking')).body.rows[0];
  assert.equal((await f.request('/api/tracking/upsert',{...row,_baseTs:row._ts,note:'Concurrent note',stage:'customs',bl_awb:'BL-NEW',bl:'BL-NEW'})).status,200);
  await p.getByRole('button',{name:'บันทึก',exact:true}).click();
  await p.getByTestId('edit-conflict').waitFor();assert.equal(await p.locator('textarea').inputValue(),'My draft');
  assert.equal((await f.request('/api/tracking')).body.rows[0].note,'Concurrent note');
  assert.equal(await p.getByRole('button',{name:'บันทึก',exact:true}).isDisabled(),true);
  await p.getByTestId('edit-conflict').getByRole('button').click();
  const again=(await f.request('/api/tracking')).body.rows[0];
  assert.equal((await f.request('/api/tracking/upsert',{...again,_baseTs:again._ts,bl_awb:'BL-NEWER',bl:'BL-NEWER'})).status,200);
  await p.getByRole('button',{name:'บันทึก',exact:true}).click();await p.getByTestId('edit-conflict').waitFor();
  assert.equal((await f.request('/api/tracking')).body.rows[0].note,'Concurrent note','a second race must still reject stale data');
  await p.getByTestId('edit-conflict').getByRole('button').click();
  await p.getByRole('button',{name:'บันทึก',exact:true}).click();await p.getByRole('button',{name:'แก้ไข',exact:true}).waitFor();
  const saved=(await f.request('/api/tracking')).body.rows[0];assert.equal(saved.note,'My draft');assert.equal(saved.stage,'received');assert.equal(saved.bl_awb,'BL-NEWER','untouched fields must adopt the concurrent value');assert.equal(saved._stageManual,true);
  await p.reload();await p.getByText('PO-FIXTURE',{exact:true}).first().click();await p.getByRole('button',{name:'แก้ไข',exact:true}).click();assert.equal(await p.locator('textarea').inputValue(),'My draft');
  assert.deepEqual(errors,[]);console.log('Edit conflict: stale save rejected, draft preserved, explicit review required, latest untouched fields retained, status saved and reopened.');
 }finally{if(browser)await browser.close();await f.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
