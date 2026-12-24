import assert from 'node:assert/strict';
import api from '../workers/reserve-orders-api/src/index.js';
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const pem='-----BEGIN PRIVATE KEY-----\n'+Buffer.from(await crypto.subtle.exportKey('pkcs8',pair.privateKey)).toString('base64')+'\n-----END PRIVATE KEY-----';
const env={FIREBASE_PROJECT_ID:'oyakoko-test',FIREBASE_CLIENT_EMAIL:'test@example.com',FIREBASE_PRIVATE_KEY:pem};
const docs=new Map();const originalFetch=globalThis.fetch;
const transactions=new Map();
function copyMaskedFields(target, source, fieldPath){
 const parts=fieldPath.split('.');let dest=target,src=source;
 for(const part of parts.slice(0,-1)){
  dest[part] ||= {mapValue:{fields:{}}};
  dest=dest[part].mapValue.fields;src=src[part].mapValue.fields;
 }
 dest[parts.at(-1)]=structuredClone(src[parts.at(-1)]);
}
globalThis.fetch=async(url,options)=>{
 if(url==='https://oauth2.googleapis.com/token')return Response.json({access_token:'test-only'});
 assert(!url.includes('/documents/:'));
 const body=JSON.parse(options.body);
 if(url.endsWith(':rollback'))return Response.json({});
 if(url.endsWith(':beginTransaction')){const id=crypto.randomUUID();transactions.set(id,{snapshot:structuredClone(docs),reads:[]});return Response.json({transaction:id});}
 if(url.endsWith(':batchGet')){const txn=transactions.get(body.transaction);const view=txn?.snapshot||docs;if(txn)txn.reads.push(...body.documents);return Response.json(body.documents.map(name=>{assert(name.startsWith('projects/'));return view.has(name)?{found:view.get(name)}:{missing:name};}));}
 if(url.endsWith(':commit')){
  const txn=transactions.get(body.transaction);
  if(txn?.reads.some(name=>JSON.stringify(docs.get(name))!==JSON.stringify(txn.snapshot.get(name))))return Response.json({error:{status:'ABORTED'}},{status:409});
  for(const write of body.writes||[]){
   if(write.update){const old=docs.get(write.update.name);if(write.currentDocument?.exists===false&&old)return Response.json({error:{status:'ALREADY_EXISTS'}},{status:409});}
  }
  for(const write of body.writes||[]){if(write.update){let next=structuredClone(write.update);if(write.updateMask){next={name:next.name,fields:structuredClone(docs.get(next.name)?.fields||{})};for(const f of write.updateMask.fieldPaths)copyMaskedFields(next.fields,write.update.fields,f);}docs.set(next.name,next);}}
  return Response.json({commitTime:new Date().toISOString()});
 }
 throw Error('unexpected URL');
};
const base={idempotencyKey:crypto.randomUUID(),contentHash:'a'.repeat(64),customer:{name:'架空APIテスト'},pickup:{date:'2026-10-19',time:'10:45'},note:'架空',items:[{lineId:'pid-m003',productId:'m003',quantity:2}]};
async function post(path,body){return api.fetch(new Request('https://example.test'+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://oyakoko-onigiri.web.app'},body:JSON.stringify(body)}),env);}
try{
 const first=await post('/v1/orders',base);assert.equal(first.status,201);const saved=await first.json();
 const repeat=await post('/v1/orders',base);assert.equal(repeat.status,200);assert.equal((await repeat.json()).reservationNumber,saved.reservationNumber);
 const changed=await post('/v1/orders',{...base,items:[{lineId:'pid-m003',productId:'m003',quantity:3}]});assert.equal(changed.status,409);
 await post('/v1/orders',{...base,idempotencyKey:crypto.randomUUID(),pickup:{date:'2026-10-20',time:'10:45'}});
 const third=await (await post('/v1/orders',{...base,idempotencyKey:crypto.randomUUID()})).json();assert.equal(third.reservationNumber,'261019-0002');
 const report=await post('/v1/orders/line-handoff',{orderId:saved.orderId,idempotencyKey:base.idempotencyKey,status:'open_attempted'});assert.equal(report.status,200);
 const order=docs.get('projects/oyakoko-test/databases/(default)/documents/orders/'+saved.orderId);assert(order.fields.items.arrayValue.values.length===1);assert.equal(order.fields.status.stringValue,'pending');assert.equal(order.fields.revision.integerValue,'1');assert.equal(order.fields.lineHandoff.mapValue.fields.status.stringValue,'open_attempted');
 const bentoKey=crypto.randomUUID();const bentoBody={idempotencyKey:bentoKey,contentHash:'b'.repeat(64),customer:{name:'弁当テスト'},pickup:{date:'2026-10-19',time:'11:00'},note:'',items:[{lineId:'bento-m005',productId:'bento',bentoChoiceId:'m005',quantity:1}]};
 const bentoRes=await post('/v1/orders',bentoBody);assert.equal(bentoRes.status,201);const bentoSaved=await bentoRes.json();
 const bentoDoc=docs.get('projects/oyakoko-test/databases/(default)/documents/orders/'+bentoSaved.orderId);
 const bentoItem=bentoDoc.fields.items.arrayValue.values[0].mapValue.fields;
 const comp=bentoItem.bentoComposition.arrayValue.values;
 assert.equal(comp.length,1);assert.equal(comp[0].mapValue.fields.productId.stringValue,'m005');assert.equal(comp[0].mapValue.fields.quantity.integerValue,'2');
 const bentoRepeat=await post('/v1/orders',bentoBody);assert.equal(bentoRepeat.status,200);assert.equal((await bentoRepeat.json()).orderId,bentoSaved.orderId);
 const bentoDoc2=docs.get('projects/oyakoko-test/databases/(default)/documents/orders/'+bentoSaved.orderId);assert.equal(bentoDoc2.fields.revision.integerValue,'1');
 const availabilityPath='projects/oyakoko-test/databases/(default)/documents/menu_availability/default';
 function setSuspended(id, value) {
  docs.set(availabilityPath,{name:availabilityPath,fields:{items:{mapValue:{fields:{[id]:{mapValue:{fields:{suspended:{booleanValue:value},soldOut:{booleanValue:true}}}}}}}}});
 }
 setSuspended('m013',true);
 for(const date of ['2026-10-19','2026-10-20','2026-11-01']){
  const before=docs.size;
  const blocked=await post('/v1/orders',{...base,idempotencyKey:crypto.randomUUID(),pickup:{date,time:'10:45'},items:[{lineId:'pid-m013',productId:'m013',quantity:1}]});
  assert.equal(blocked.status,409);assert.equal((await blocked.json()).error,'product_suspended');assert.equal(docs.size,before);
 }
 const pausedBento=await post('/v1/orders',{...bentoBody,idempotencyKey:crypto.randomUUID(),items:[{lineId:'bento-m013',productId:'bento',bentoChoiceId:'m013',quantity:1}]});
 assert.equal(pausedBento.status,409);
 const unaffected=await post('/v1/orders',{...base,idempotencyKey:crypto.randomUUID()});assert.equal(unaffected.status,201);
 setSuspended('m013',false);
 const resumed=await post('/v1/orders',{...base,idempotencyKey:crypto.randomUUID(),items:[{lineId:'pid-m013',productId:'m013',quantity:1}]});assert.equal(resumed.status,201);
 setSuspended('m005',true);
 const fixedPaused=await post('/v1/orders',{...bentoBody,idempotencyKey:crypto.randomUUID()});assert.equal(fixedPaused.status,409);
 const alreadySaved=await post('/v1/orders',bentoBody);assert.equal(alreadySaved.status,200);
 console.log('OK: 販売休止は全受取日・弁当内訳で拒否、解除・他商品・保存済み再送は成功');
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 function setStock(id, remaining, stockDate=today){
  docs.set(availabilityPath,{name:availabilityPath,fields:{items:{mapValue:{fields:{[id]:{mapValue:{fields:{remainingStock:remaining===null?{nullValue:null}:{integerValue:String(remaining)},stockDate:{stringValue:stockDate},suspended:{booleanValue:false}}}}}}}}});
 }
 function stockRemaining(id){return Number(docs.get(availabilityPath).fields.items.mapValue.fields[id].mapValue.fields.remainingStock.integerValue);}
 function stockBody(quantity=1,date=today){return {...base,idempotencyKey:crypto.randomUUID(),pickup:{date,time:'16:00'},items:[{lineId:'pid-m013',productId:'m013',quantity}]};}
 setStock('m013',3);
 const stockOrder=stockBody(2);
 assert.equal((await post('/v1/orders',stockOrder)).status,201);assert.equal(stockRemaining('m013'),1);
 assert.equal((await post('/v1/orders',stockOrder)).status,200);assert.equal(stockRemaining('m013'),1);
 const shortage=await post('/v1/orders',stockBody(2));assert.equal(shortage.status,409);assert.equal((await shortage.json()).error,'insufficient_stock');assert.equal(stockRemaining('m013'),1);
 assert.equal((await post('/v1/orders',stockBody(99,'2099-01-01'))).status,201);assert.equal(stockRemaining('m013'),1);
 assert.equal((await post('/v1/orders',stockBody(1))).status,201);assert.equal(stockRemaining('m013'),0);
 assert.equal((await post('/v1/orders',stockBody(1))).status,409);
 // 日付が変わった残数と、空欄（制限なし）は消費しない。
 setStock('m013',0,'2000-01-01');assert.equal((await post('/v1/orders',stockBody(3))).status,201);assert.equal(stockRemaining('m013'),0);
 setStock('m013',null);assert.equal((await post('/v1/orders',stockBody(3))).status,201);
 // 同時注文は残数1を取り合い、1件だけ保存される。
 setStock('m013',1);
 const simultaneous=await Promise.all([post('/v1/orders',stockBody()),post('/v1/orders',stockBody())]);
 assert.deepEqual(simultaneous.map(r=>r.status).sort(),[201,409]);assert.equal(stockRemaining('m013'),0);
 // 単品＋弁当の同じ具材を合算。鮭＋鮭のお弁当は1食で2個消費。
 setStock('m005',3);
 const combo={...stockBody(),items:[{lineId:'salmon',productId:'m005',quantity:1},{lineId:'salmon-bento',productId:'bento',bentoChoiceId:'m005',quantity:1}]};
 assert.equal((await post('/v1/orders',combo)).status,201);assert.equal(stockRemaining('m005'),0);
 setStock('m005',2);
 assert.equal((await post('/v1/orders',{...combo,idempotencyKey:crypto.randomUUID()})).status,409);assert.equal(stockRemaining('m005'),2);
 assert.equal(docs.get(availabilityPath).fields.items.mapValue.fields.m005.mapValue.fields.suspended.booleanValue,false);
 assert.equal(docs.get(availabilityPath).fields.items.mapValue.fields.m005.mapValue.fields.stockDate.stringValue,today);
 console.log('OK: 本日残数の原子的減算・超過拒否・再送・同時注文・翌日予約・日付切替・弁当合算');
 // お米（全種類の合計）と具材の残数を同時に確認し、足りなければどちらも減らさない。
 function setStocks(map){
  const fields={};for(const [id,n] of Object.entries(map))fields[id]={mapValue:{fields:{remainingStock:{integerValue:String(n)},stockDate:{stringValue:today}}}};
  docs.set(availabilityPath,{name:availabilityPath,fields:{items:{mapValue:{fields}}}});
 }
 const riceBody=items=>({...stockBody(),items});
 const mixed=[{lineId:'la',productId:'m013',quantity:2},{lineId:'lb',productId:'bento',bentoChoiceId:'m012',quantity:1},{lineId:'lc',productId:'m017',quantity:3}];
 setStocks({rice:5,m013:3});
 assert.equal((await post('/v1/orders',riceBody(mixed))).status,201);assert.equal(stockRemaining('rice'),1);assert.equal(stockRemaining('m013'),1);
 const riceShort=await post('/v1/orders',riceBody([{lineId:'la',productId:'m013',quantity:1},{lineId:'lb',productId:'m012',quantity:1}]));
 assert.equal(riceShort.status,409);assert.deepEqual((await riceShort.json()).productIds,['rice']);assert.equal(stockRemaining('rice'),1);assert.equal(stockRemaining('m013'),1);
 setStocks({rice:0});
 assert.equal((await post('/v1/orders',riceBody([{lineId:'lc',productId:'m017',quantity:1}]))).status,201);
 assert.equal((await post('/v1/orders',stockBody(3,'2099-01-01'))).status,201);assert.equal(stockRemaining('rice'),0);
 setStocks({rice:1});
 const riceRace=await Promise.all([post('/v1/orders',riceBody([{lineId:'la',productId:'m012',quantity:1}])),post('/v1/orders',riceBody([{lineId:'la',productId:'m014',quantity:1}]))]);
 assert.deepEqual(riceRace.map(r=>r.status).sort(),[201,409]);assert.equal(stockRemaining('rice'),0);
 console.log('OK: お米の合計残数の減算・具材との同時判定・惣菜除外・翌日予約・同時注文');
 const bad=await api.fetch(new Request('https://example.test/v1/orders',{method:'POST',headers:{Origin:'https://evil.test'},body:'{}'}),env);assert.equal(bad.status,403);
 console.log('OK: API保存・再試行・改変ハッシュ・日付別連番・LINE報告・bentoComposition・revision・CORS（実データ未使用）');
}finally{globalThis.fetch=originalFetch;}
