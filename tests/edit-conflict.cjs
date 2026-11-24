'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../import-export-os.html'),'utf8');
function method(name){const start=new RegExp('^  (?:async )?'+name+'\\(','m').exec(source).index;const tail=source.slice(start);const next=/\n  (?:async )?[A-Za-z_$][\w$]*\([^\n]*\)\s*\{/.exec(tail.slice(1));return tail.slice(0,next.index+1).trim();}
const app=vm.runInNewContext('({'+['mergeEdit','acceptEditConflict','editIdentity','reviewEditConflict'].map(method).join(',')+'})');
const plain=v=>JSON.parse(JSON.stringify(v));
test('three-way draft merge preserves concurrent fields and independent checklist edits',()=>{
 const base={note:'a',bl:'old',documentChecklist:{invoice:'pending',packing:'pending'},bills:[1],_baseTs:1};
 const draft={...base,note:'mine',documentChecklist:{invoice:'done',packing:'pending'}};
 const latest={...base,note:'theirs',bl:'new',documentChecklist:{invoice:'pending',packing:'done'},bills:[2],_baseTs:2};
 const changes=[],result=app.mergeEdit(base,draft,latest,'',changes);
 assert.deepEqual(plain(result),{note:'mine',bl:'new',documentChecklist:{invoice:'done',packing:'done'},bills:[2]});assert.equal(changes.length,1);assert.equal(changes[0].field,'note');
});
test('arrival identity and evidence cannot be merged across different voyages',()=>{
 const base={vessel:'A',voyage:'1',etsActualArrivalDate:'',_baseTs:1},draft={...base,voyage:'2'},latest={...base,etsActualArrivalDate:'2026-11-24',_baseTs:2};
 const changes=[],result=app.mergeEdit(base,draft,latest,'',changes);assert.equal(result.voyage,'2');assert.equal(result.etsActualArrivalDate,'');assert.equal(changes.length,1);
});
test('late conflict cannot attach to a different editor or a different shipment identity',async()=>{
 const a={...app,_editToken:2,state:{editForm:{poNo:'PO'}},setState(u,cb){Object.assign(this.state,u);if(cb)cb();},allShipments:()=>[],canEditPo:()=>true};
 await a.reviewEditConflict(1);assert.equal(a.state.editConflict,undefined);
 await a.reviewEditConflict(2);assert.equal(a.state.editConflict.blocked,true);
 assert.notEqual(a.editIdentity({poNo:'PO',company:'KOB',_shipmentId:'a'}),a.editIdentity({poNo:'PO',company:'KOB',_shipmentId:'b'}));
});
