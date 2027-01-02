import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {handle,validState} from '../worker.mjs';
const names=[['a','A',118.1],['b','LONG STATION',118.2],['c','C',118.3],['d','D',118.4],['other','OTHER',119.1]];
const master=names.map(([id,name,f])=>({id,type:'COM',comGroup:id==='other'?'COM2':'COM1',name,airports:[],memo:'synthetic',values:[{frequency:String(f),note:'TEST'}]}));
const project={id:'project-order',name:'Synthetic',dep:'ZZAA',arr:'ZZBB',layout:master.map((m,i)=>({key:m.id,masterId:m.id,group:m.comGroup,x:i===4?42:i*30})),fields:['TEST PILOT','2027.    .    '],active:'',dirty:false,updatedAt:'2027-01-01T00:00:00Z'};
let state={master:structuredClone(master),templates:[],projects:[structuredClone(project)]},writes=0;
assert(validState(state));
const db={prepare(){return {first:async()=>({data:JSON.stringify(state)}),bind(data){return {run:async()=>{assert(validState(JSON.parse(data)));state=JSON.parse(data);writes++}}}}}};
const browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const errors=[];
async function open(width=1440){
 const c=await browser.newContext({viewport:{width,height:900},hasTouch:width<500,deviceScaleFactor:1});
 await c.route('**/*',async route=>{
  const r=route.request(),url=r.url();if(!url.startsWith('https://matsulog.test/'))return route.abort();
  if(url.startsWith('https://matsulog.test/fonts/noto-sans-jp/')){const path=new URL(url).pathname;return route.fulfill({status:200,contentType:path.endsWith('.css')?'text/css':'font/woff2',body:await readFile('public'+path)})}
  const res=await handle(new Request(url,{method:r.method(),headers:await r.allHeaders(),body:['GET','HEAD'].includes(r.method())?undefined:r.postData()}),{PUBLIC_TRIAL:'true',ALLOWED_HOST:'matsulog.test',DB:db});
  return route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:Buffer.from(await res.arrayBuffer())});
 });
 const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
 await p.goto('https://matsulog.test/');await p.waitForFunction(()=>!document.querySelector('.work').inert);await p.evaluate(()=>document.fonts.ready);
 await p.locator('#projectMenu').click();await p.locator('[data-project-open="project-order"]').click();
 return [c,p];
}
async function measure(p){return p.evaluate(()=>{
 const cards=sel=>Object.fromEntries([...document.querySelectorAll(sel+' .freqStation')].map(c=>[c.dataset.key,{left:c.offsetLeft,width:c.offsetWidth,right:c.offsetLeft+c.offsetWidth,lane:c.parentElement.clientWidth}]));
 return {paper:cards('#freq'),board:cards('#frequencyEditBoard'),order:[...document.querySelectorAll('#selectedRows .chosenGroup:first-child .chosenRow')].map(c=>c.dataset.key),bad:document.querySelector('#paper').classList.contains('invalid-print')};
})}
const [first,baseline]=await open();const sizes=(await measure(baseline)).paper;await first.close();
const W=Object.fromEntries(Object.entries(sizes).map(([k,v])=>[k,v.width])),L=sizes.a.lane;const gap=7;
assert(W.b>W.c,'long/short fixture');assert(L>W.a+W.b+W.c+W.d+55,'space for scenarios');
function fixture(lefts){
 state={master:structuredClone(master),templates:[],projects:[structuredClone(project)]};
 for(const item of state.projects[0].layout){if(item.key==='other')continue;item.x=lefts[item.key]/(L-W[item.key])*100}
 assert(validState(state));
}
function same(a,b,keys){for(const key of keys){assert.deepEqual(a.paper[key],b.paper[key],key+' paper moved');assert.deepEqual(a.board[key],b.board[key],key+' editor moved')}}
function check(m){assert.equal(m.bad,false);for(const k of Object.keys(m.paper))assert.deepEqual(m.paper[k],m.board[k],k+' editor/print geometry mismatch');let a=m.order.map(k=>m.paper[k]);for(let i=1;i<a.length;i++)assert(a[i].left-a[i-1].right>=gap-1);assert(a[0].left>=0);assert(a.at(-1).right<=L)}
function row(p,key){return p.locator('#selectedRows .chosenRow[data-key="'+key+'"]')}
async function scenario(label,lefts,key,btn,expected,unchanged,width=1440){
 fixture(lefts);const [c,p]=await open(width);const before=await measure(p);check(before);
 assert(await row(p,key).locator(btn).isEnabled());await row(p,key).locator(btn).click();
 const after=await measure(p);check(after);assert.deepEqual(after.order,expected,label);same(before,after,unchanged);
 const priorX=Object.fromEntries(state.projects[0].layout.map(x=>[x.key,x.x]));
 await p.locator('#saveProject').click();await p.waitForFunction(()=>document.querySelector('#projectMark').textContent==='保存済み');
 assert.deepEqual(state.master,master);for(const k of unchanged)assert.equal(state.projects[0].layout.find(x=>x.key===k).x,priorX[k],k+' stored x changed');
 await p.reload();await p.waitForFunction(()=>!document.querySelector('.work').inert);await p.evaluate(()=>document.fonts.ready);
 await p.locator('#projectMenu').click();await p.locator('[data-project-open="project-order"]').click();
 const reload=await measure(p);check(reload);assert.deepEqual(reload,after,label+' reload differs');
 await p.locator('#print').click();assert(await p.locator('#paperFrame').isVisible());const print=await measure(p);assert.deepEqual(print.paper,after.paper);
 await c.close();console.log('PASS',label,before.paper[key].left,'→',after.paper[key].left);
 return {before,after};
}
// A large free space before B: C moves left of B, B stays.
let a=0,b=W.a+W.c+gap*3,c=b+W.b+gap,d=c+W.c+gap;
await scenario('up with free space',{a,b,c,d},'c','.moveUp',['a','c','b','d'],['a','b','d','other']);
// Tight left bound: C cannot fit before B without moving B; only B shifts.
a=0;b=W.a+gap;c=b+W.b+gap;d=c+W.c+gap*2;
let out=await scenario('up tight unequal widths',{a,b,c,d},'c','.moveUp',['a','c','b','d'],['a','d','other']);
assert.equal(out.after.paper.c.left,out.before.paper.a.right+gap);
assert.equal(out.after.paper.b.left,out.after.paper.c.right+gap);
// Free right gap: B moves behind C, C stays.
a=0;b=W.a+gap;c=b+W.b+gap;d=c+W.c+W.b+gap*3;
await scenario('down with free space',{a,b,c,d},'b','.moveDown',['a','c','b','d'],['a','c','d','other'],393);
// Tight right bound: B cannot fit after C unless C shifts left, only C moves.
a=0;b=W.a+gap;c=b+W.b+gap;d=c+W.c+gap;
out=await scenario('down tight unequal widths',{a,b,c,d},'b','.moveDown',['a','c','b','d'],['a','d','other']);
assert.equal(out.after.paper.b.right,out.before.paper.d.left-gap);
assert.equal(out.after.paper.c.right,out.after.paper.b.left-gap);
// Boundary buttons do not change layout.
fixture({a,b,c,d});const [c2,p2]=await open();let before=await measure(p2);
assert(await row(p2,'a').locator('.moveUp').isDisabled());assert(await row(p2,'d').locator('.moveDown').isDisabled());assert.deepEqual(await measure(p2),before);
await c2.close();
// Previously saved tight but non-overlapping positions: do not reflow or
// reduce the existing minimum spacing to force a requested swap.
a=0;b=W.a+2;c=b+W.b+2;d=c+W.c+2;
fixture({a,b,c,d});const [c3,p3]=await open();const cramped=await measure(p3);
assert.equal(cramped.bad,false);const oldState=structuredClone(state);
await row(p3,'c').locator('.moveUp').click();assert.deepEqual(await measure(p3),cramped);
assert.equal(await p3.locator('#projectMark').textContent(),'保存済み');assert.deepEqual(state,oldState);
await c3.close();console.log('PASS unavailable swap leaves all positions and saved state unchanged');
assert.deepEqual(errors,[]);assert.equal(writes,4);await browser.close();
