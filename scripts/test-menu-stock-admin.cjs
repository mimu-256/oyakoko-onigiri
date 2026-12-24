const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function element(tag) {
  return {tag, children:[], dataset:{}, textContent:'', value:'', disabled:false,
    appendChild(child){this.children.push(child);},
    setAttribute(key,value){this[key]=value;},getAttribute(key){return this[key];}};
}
const root=element('div');
const today='2026-12-19';
let remote={items:{m022:{remainingStock:4,stockDate:today,soldOut:true,suspended:false}}};
let writes=0;
let error='';
const ref={};
const db={collection(){return {doc(){return ref;}};},async runTransaction(callback){
  await callback({async get(){return {exists:true,data:()=>structuredClone(remote)};},
    set(_ref,payload,options){assert.equal(options.merge,true);writes++;for(const [id,row] of Object.entries(payload.items))remote.items[id]={...remote.items[id],...row};}
  });
}};
const context={window:{MenuCatalog:true},MenuCatalog:{groups:[{label:'限定',items:[{id:'m022',name:'チャーシューマヨ\n(12月限定)'}]}]},
  MenuAvailability:{getJstDateString:()=>today,riceStockId:'rice'},listRoot:root,localState:structuredClone(remote.items),
  document:{createElement:element,createTextNode:text=>({textContent:text})},
  firebase:{firestore:{FieldValue:{serverTimestamp:()=> 'timestamp'}}},
  saving:false,savingStoreClosed:false,getDb:()=>db,setError:msg=>{error=msg;},
  loadRemoteState:()=>{context.localState=structuredClone(remote.items);context.renderList();return Promise.resolve();}
};
vm.createContext(context);
const source=fs.readFileSync('js/menu-admin.js','utf8');
for(const name of ['buildStockInput','renderList','persistStock']){
  const start=source.indexOf('  function '+name+'(');
  const end=source.indexOf('\n  function ',start+1);
  vm.runInContext(source.slice(start,end),context);
}
function stockInput(){return root.children.at(-1).children[1].children[0].children.at(-1).children[1];}
function render(){root.children=[];context.renderList();}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
 render();
 const row=root.children.at(-1).children[1].children[0];
 assert.equal(row.children[0].textContent,'チャーシューマヨ');
 assert.equal(row.children.length,4);assert.equal(stockInput().value,'4');
 let input=stockInput();input.value='2';context.persistStock(input);await flush();
 assert.equal(remote.items.m022.remainingStock,2);assert.equal(remote.items.m022.soldOut,true);assert.equal(remote.items.m022.suspended,false);
 // 注文で残数が先に変わったとき、編集中の値で上書きしない。
 render();input=stockInput();remote.items.m022.remainingStock=1;input.value='5';context.persistStock(input);await flush();
 assert.equal(remote.items.m022.remainingStock,1);assert.match(error,/残数が変わりました/);
 render();input=stockInput();input.value='';context.persistStock(input);await flush();assert.equal(remote.items.m022.remainingStock,null);
 for(const invalid of ['-1','1.5','10000','abc']){
  render();input=stockInput();const count=writes;input.value=invalid;context.persistStock(input);await flush();assert.equal(writes,count);assert.match(error,/整数/);
 }
 render();input=stockInput();input.dataset.date='2026-12-18';input.value='5';const count=writes;context.persistStock(input);await flush();assert.equal(writes,count);
 // お米（全種類の合計）の残数も同じ仕組みで保存する。
 const riceInput=()=>root.children.find(c=>c.className.includes('--rice')).children[1].children[1];
 render();input=riceInput();assert.equal(input.value,'');input.value='80';context.persistStock(input);await flush();
 assert.equal(remote.items.rice.remainingStock,80);assert.equal(remote.items.rice.stockDate,today);
 render();assert.equal(riceInput().value,'80');
 console.log('OK: 管理画面の残数配置・限定表記省略・保存・空欄解除・不正値・競合・日付変更');
})().catch(err=>{console.error(err);process.exitCode=1;});
