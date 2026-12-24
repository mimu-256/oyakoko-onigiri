const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = {window:{}, Intl, Date};
vm.createContext(context);
vm.runInContext(fs.readFileSync('js/menu-availability.js','utf8'), context);
const menu = {m013:{name:'梅かつお'}};
const availability=context.window.MenuAvailability;
availability.applyItemsToMap(menu,{m013:{soldOut:true,suspended:true}});
assert.equal(menu.m013.suspended,true);
assert.equal(menu.m013.soldOut,true);
availability.applyItemsToMap(menu,{m013:{soldOut:true,suspended:false}});
assert.equal(menu.m013.suspended,false);
assert.equal(menu.m013.soldOut,true);
availability.applyItemsToMap(menu,null);
assert.equal(menu.m013.suspended,undefined);
const source=fs.readFileSync('js/reserve.js','utf8');
function extract(name){
 const start=source.indexOf('  function '+name+'(');
 const end=source.indexOf('\n  function ',start+1);
 return source.slice(start,end);
}
Object.assign(context,{
 ITEM_MAP:menu,cart:{m013:1},
 toDateInputString:()=> '2026-12-19',
 isStoreClosedMode:()=>false,
});
for(const name of ['itemSoldOutMessage','hasStoreClosedPickupConflict','soldOutAppliesToPickupDate','cartSoldOutConflictsForDate','soldOutConflictMessage']){
 vm.runInContext(extract(name),context);
}
for(const date of ['2026-12-19','2026-12-20','2027-01-01']){
 menu.m013.suspended=true;
 assert.match(context.soldOutConflictMessage(date),/販売休止/);
}
menu.m013.suspended=false;menu.m013.soldOut=true;
assert.equal(context.soldOutConflictMessage('2026-12-20'),'');
assert.match(context.soldOutConflictMessage('2026-12-19'),/売り切れ/);
menu.m013.soldOut=false;
assert.equal(context.soldOutConflictMessage('2026-12-19'),'');
console.log('OK: 販売休止の適用・解除・全受取日チェック・従来の本日売切を維持');

const today=availability.getJstDateString();
availability.applyItemsToMap(menu,{m013:{remainingStock:2,stockDate:today}});
assert.equal(menu.m013.remainingStock,2);
Object.assign(context,{MenuAvailability:availability,getBentoChoiceIds:()=>[],bentoCart:{}});
context.ORDER_OTHER_ITEM_IDS={m017:true};context.window.MenuAvailability=availability;
for(const name of ['todayStock','todayRiceStock','stockConflictMessage']) vm.runInContext(extract(name),context);
context.cart.m013=3;
assert.match(context.stockConflictMessage(today),/本日あと2個/);
assert.equal(context.stockConflictMessage('2099-01-01'),'');
context.cart.m013=2;
assert.equal(context.stockConflictMessage(today),'');
availability.applyItemsToMap(menu,{m013:{remainingStock:0,stockDate:'2000-01-01'}});
assert.equal(context.stockConflictMessage(today),'');
availability.applyItemsToMap(menu,{m013:{remainingStock:null,stockDate:today}});
assert.equal(menu.m013.remainingStock,undefined);
assert.equal(context.stockConflictMessage(today),'');
console.log('OK: 残数の読込・数量超過・翌日予約・日付切替・空欄解除');

// お米：全種類を合算、弁当は2個分、惣菜は数えない。
Object.assign(menu,{m005:{name:'鮭'},m012:{name:'ツナマヨ'},m017:{name:'だし巻き'}});
Object.assign(context,{BENTO_FIXED_ID:'m005',getBentoChoiceIds:()=>['m012'],bentoCart:{m012:1},cart:{m013:2,m017:9}});
availability.applyItemsToMap(menu,{rice:{remainingStock:4,stockDate:today}});
assert.equal(context.stockConflictMessage(today),'');
availability.applyItemsToMap(menu,{rice:{remainingStock:3,stockDate:today}});
assert.match(context.stockConflictMessage(today),/全種類あわせて本日あと3個/);
assert.equal(context.stockConflictMessage('2099-01-01'),'');
availability.applyItemsToMap(menu,{rice:{remainingStock:0,stockDate:today}});
assert.match(context.stockConflictMessage(today),/受付を終了/);
availability.applyItemsToMap(menu,{rice:{remainingStock:0,stockDate:'2000-01-01'}});
assert.equal(context.stockConflictMessage(today),'');
availability.applyItemsToMap(menu,null);
assert.equal(availability.riceStockToday(),null);
console.log('OK: お米の合計残数（合算・弁当2個分・惣菜除外・翌日・日付切替）');
