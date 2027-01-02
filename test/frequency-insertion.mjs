import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {chromium} from 'playwright';
mkdirSync('test-results',{recursive:true});
import {handle,validState} from '../worker.mjs';
const fixture={
 master:[
  {id:'com-from',type:'COM',name:'TEST FROM',airports:['ZZAA'],memo:'synthetic',values:[{frequency:'118.123',note:'TEST A'}]},
  {id:'com-to',type:'COM',comGroup:'COM2',name:'TEST TO',airports:['ZZBB'],memo:'synthetic',values:[{frequency:'119.234',note:'TEST B'}]},
  {id:'nav-general',type:'NAV',name:'TEST NAV',airports:[],memo:'synthetic',values:[{frequency:'112.345',note:'TEST N'}]},
  {id:'com-unrelated',type:'COM',comGroup:'COM1',name:'OTHER TEST',airports:['ZZCC'],memo:'synthetic',values:[{frequency:'120.234',note:'TEST C'}]},
  {id:'legacy-only',type:'NAV',name:'LEGACY TEST',airports:['ZZDD'],memo:'synthetic',values:[{frequency:'114.567',note:'LEGACY'}]},
  {id:'legacy-com',type:'COM',name:'LEGACY COM',airports:['ZZDD'],memo:'keep legacy',values:[{frequency:'121.234',note:'LEGACY COM'}]},
 ],
 templates:[{id:'keep-template',name:'Legacy stored item',dep:'ZZAA',arr:'ZZBB',layout:[{key:'temp-station',masterId:'legacy-only',group:'NAV1',x:15}]}],
 projects:[{id:'project-a',name:'架空テスト経路',dep:'ZZAA',arr:'ZZBB',layout:[{key:'existing-freq',masterId:'com-from',group:'COM1',x:10}],fields:['TEST PILOT','2027-01-01','TEST SHIP'],active:'keep-template',dirty:false,updatedAt:'2027-01-01T00:00:00Z'}],
};
assert(validState(fixture));let state=structuredClone(fixture), writes=0, failNextWrite=false, delayNextWrite=false;
const db={prepare(sql){return {first:async()=>state===null?null:({data:JSON.stringify(state)}),bind(data){return {run:async()=>{assert(validState(JSON.parse(data)));if(delayNextWrite){delayNextWrite=false;await new Promise(r=>setTimeout(r,350))}if(failNextWrite){failNextWrite=false;throw Error("synthetic save failure")}state=JSON.parse(data);writes++}}}}}};
const browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const errors=[];
async function context(width,height,mobile=false){
 const c=await browser.newContext({viewport:{width,height},hasTouch:mobile,deviceScaleFactor:1});
 await c.route('**/*',async route=>{
  const r=route.request(), url=r.url();
  if(!url.startsWith('https://matsulog.test/'))return route.abort();
  if(url.startsWith('https://matsulog.test/fonts/noto-sans-jp/')){
   const path=new URL(url).pathname, ext=path.endsWith('.css')?'text/css':path.endsWith('.woff2')?'font/woff2':'text/plain';
   return route.fulfill({status:200,contentType:ext,body:await readFile('public'+path)});
  }
  const request=new Request(url,{method:r.method(),headers:await r.allHeaders(),body:['GET','HEAD'].includes(r.method())?undefined:r.postData()});
  let response;try{response=await handle(request,{PUBLIC_TRIAL:'true',ALLOWED_HOST:'matsulog.test',DB:db})}catch(e){if(e.message!=='synthetic save failure')throw e;response=new Response(JSON.stringify({error:'storage_unavailable'}),{status:503,headers:{'Content-Type':'application/json'}})}
  return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())})
 });
 const page=await c.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 return [c,page]
}
async function ready(page,path='/'){await page.goto('https://matsulog.test'+path);await page.waitForFunction(()=>!document.querySelector('.work').inert);await page.evaluate(()=>document.fonts.ready);}
async function waitSaved(page){await page.waitForFunction(()=>!document.querySelector('.work').inert);await page.evaluate(()=>document.fonts.ready);}

function record(id,group,suffix,frequency,multi=false){
 return {id,type:group.startsWith('NAV')?'NAV':'COM',...(group.startsWith('COM')?{comGroup:group}:{}),name:suffix,airports:[],memo:'synthetic only',values:[{frequency,note:suffix},...(multi?[{frequency:group.startsWith('NAV')?'116.4':'124.4',note:'Second'}]:[])]}
}
function projectLayout(group,entries){
 return entries.map(([id,x])=>({key:id+'-pos',masterId:id,group,x}))
}
for(const [width,height] of [[1440,900],[393,760],[320,640]]){
 for(const group of ['COM1','COM2','NAV1','NAV2']){
  state=structuredClone(fixture);
  const nav=group.startsWith('NAV');
  state.master.push(record('a',group,'A INSERT',nav?'110.1':'121.1'),record('b',group,'B INSERT',nav?'110.2':'121.2'),record('c',group,'C INSERT',nav?'110.3':'121.3',true),record('d',group,'D INSERT',nav?'110.5':'121.5'),record('dup',group,'DUP INSERT',nav?'110.3':'121.3'));
  state.projects[0].layout=projectLayout(group,[['a',0],['b',100]]);
  const original=structuredClone(state);
  let [ctx,p]=await context(width,height,width<500);await ready(p);
  let menu=p.locator('#projectMenu'),panel=p.locator('#panelToggle');
  let lane=p.locator('#freq [data-group="'+group+'"] .stationList');
  let board=p.locator('#frequencyEditBoard [data-group="'+group+'"] .stationList');
  let section=p.locator('#selectedRows .chosenGroup').filter({has:p.locator('h3').getByText(group,{exact:true})});
  const positions=()=>lane.locator('.freqStation').evaluateAll(es=>es.map(e=>({key:e.dataset.key,name:e.querySelector('.name').textContent,left:e.offsetLeft,width:e.offsetWidth,right:e.offsetLeft+e.offsetWidth})).sort((a,b)=>a.left-b.left));
  const selectedNames=()=>section.locator('.chosenTitle').allTextContents();
  const open=async()=>{await menu.click();await p.locator('[data-project-open=project-a]').click()};
  const add=async(name)=>{if(width<500)await panel.click();await p.locator('#searchMaster').fill(name);const row=p.locator('#picker .masterPick').filter({has:p.locator('.masterRecordName').getByText(name,{exact:true})});await row.getByRole('button',{name:group,exact:true}).click();if(width<500)await panel.click()};
  await open();const before=await positions();assert.equal(before.length,2);
  const numericGeometry=await p.evaluate(()=>{
   const snapshot=root=>[...root.querySelectorAll('.freqStation')].map(card=>({key:card.dataset.key,x:card.offsetLeft,w:card.offsetWidth,h:card.offsetHeight,centered:Math.abs(card.getBoundingClientRect().top+card.getBoundingClientRect().bottom-card.parentElement.getBoundingClientRect().top-card.parentElement.getBoundingClientRect().bottom)<.6,entries:[...card.querySelectorAll('.frequency')].map(cell=>{
    const ink=cell.querySelector('.frequencyInk'),r=cell.getBoundingClientRect(),i=ink?.getBoundingClientRect();
    return {font:parseFloat(getComputedStyle(ink).fontSize),nameFont:getComputedStyle(card.querySelector('.name')).fontSize,noteFont:getComputedStyle(card.querySelector('.note')).fontSize,fit:i.left>=r.left-.5&&i.right<=r.right+.5}
   })}));
   const paper=document.querySelector('#freq'),board=document.querySelector('#frequencyEditBoard');
   const enlarged=snapshot(paper),edit=snapshot(board);
   const legacy=document.createElement('style');legacy.textContent='.freqEntry .frequency.enlargedFrequency{display:block!important;width:auto!important;overflow:visible!important}.freqEntry .frequencyInk{font-size:inherit!important;line-height:inherit!important;transform:none!important}';
   document.head.append(legacy);const old=[...paper.querySelectorAll('.freqStation')].map(card=>({key:card.dataset.key,w:card.offsetWidth}));legacy.remove();
   return {enlarged,edit,old};
  });
  assert.deepEqual(numericGeometry.enlarged,numericGeometry.edit,'paper and editor use identical numeric geometry');
  assert.deepEqual(numericGeometry.enlarged.map(({key,w})=>({key,w})),numericGeometry.old,'enlarged digits retain old card width');
  assert(numericGeometry.enlarged.every(card=>card.entries.every(e=>Math.abs(e.font-14.667)<.1&&e.fit)),'numeric ink fits its original entry at 11pt');
  assert(numericGeometry.enlarged.every(card=>card.centered),'three-line cards are centered in the lane');
const laneWidth=await lane.evaluate(e=>e.clientWidth);
  assert.equal(before[1].right,laneWidth,'tail must be at the right edge');
  await add('C INSERT');const after=await positions();assert.equal(after.length,3);
  assert.deepEqual([after[0],after[2]],before,'existing placements must not move');
  assert.equal(after[1].left,after[0].right+7);
  assert(after[1].right+7<=after[2].left,'must retain clearance before existing tail');
  assert.deepEqual(await selectedNames(),['A INSERT','C INSERT','B INSERT']);
  assert.equal(await lane.locator('.freqStation.bad').count(),0);assert.equal(await board.locator('.freqStation.bad').count(),0);
  // Selected order follows paper coordinates; the editing board also follows the same order.
  const editOrder=await board.locator('.freqStation').evaluateAll(es=>es.sort((a,b)=>a.offsetLeft-b.offsetLeft).map(e=>e.querySelector('.name').textContent));
  assert.deepEqual(editOrder,['A INSERT','C INSERT','B INSERT']);
  await add('DUP INSERT');assert.deepEqual(await positions(),after);
  await p.locator('#saveProject').click();await waitSaved(p);
  assert.deepEqual(state.master,original.master);assert.deepEqual(state.templates,original.templates);
  assert.deepEqual(state.projects[0].layout.filter(x=>['a','b'].includes(x.masterId)),original.projects[0].layout);
  assert.equal(state.projects[0].layout.length,3);await p.reload();await p.waitForFunction(()=>!document.querySelector('.work').inert);assert.deepEqual(await positions(),after);
  // Last inter-card gap has only 8 px. Search further left and preserve every existing position.
  const previousLeft=before[1].left-after[1].width-8;
  assert(previousLeft>before[0].right+after[1].width+14,'fixture needs a genuine earlier gap');
  const previousX=100*previousLeft/(laneWidth-after[1].width);
  state.projects[0].layout=projectLayout(group,[['a',0],['c',previousX],['b',100]]);
  await ctx.close();[ctx,p]=await context(width,height,width<500);await ready(p);
  menu=p.locator('#projectMenu');panel=p.locator('#panelToggle');lane=p.locator('#freq [data-group="'+group+'"] .stationList');section=p.locator('#selectedRows .chosenGroup').filter({has:p.locator('h3').getByText(group,{exact:true})});
  await open();const blocked=await positions();assert.equal(blocked.length,3);
  assert.equal(blocked[2].left-blocked[1].right,8);assert.equal(await lane.locator('.freqStation.bad').count(),0);
  await add('D INSERT');const earlier=await positions();assert.equal(earlier.length,4);
  assert.deepEqual(earlier.filter(c=>c.name!=='D INSERT'),blocked);
  assert.equal(earlier[1].left,blocked[0].right+7);
  assert.ok(earlier[1].right+7<=blocked[1].left);
  assert.deepEqual(await selectedNames(),['A INSERT','D INSERT','C INSERT','B INSERT']);
  assert.equal(await lane.locator('.freqStation.bad').count(),0);
  // A single right-aligned card must allow addition in the leading space.
  state.projects[0].layout=projectLayout(group,[['b',100]]);
  await ctx.close();[ctx,p]=await context(width,height,width<500);await ready(p);
  menu=p.locator('#projectMenu');panel=p.locator('#panelToggle');lane=p.locator('#freq [data-group="'+group+'"] .stationList');section=p.locator('#selectedRows .chosenGroup').filter({has:p.locator('h3').getByText(group,{exact:true})});
  await open();const right=await positions();await add('D INSERT');const leading=await positions();assert.equal(leading.length,2);assert.equal(leading[0].left,0);assert.deepEqual(leading.slice(1),right);
  assert.deepEqual(await selectedNames(),['D INSERT','B INSERT']);
  // Genuine insufficient room: no inter-card/leading/trailing space meets the width and both required clearances.
  state.projects[0].layout=projectLayout(group,[['a',0],['c',100*(before[0].right+7)/(laneWidth-after[1].width)],['b',100]]);
  // Widen all existing cards with synthetic long station names; separate fixture for tight lanes.
  const widest=record('wide',group,'W'.repeat(140),nav?'111.8':'123.8');
  state.master.push(widest);
  await ctx.close();[ctx,p]=await context(width,height,width<500);await ready(p);
  menu=p.locator('#projectMenu');panel=p.locator('#panelToggle');lane=p.locator('#freq [data-group="'+group+'"] .stationList');section=p.locator('#selectedRows .chosenGroup').filter({has:p.locator('h3').getByText(group,{exact:true})});
  await open();const tight=await positions();await add(widest.name);assert.deepEqual(await positions(),tight);
  if(width<500)await panel.click();assert.match(await p.locator('#duplicateNotice').textContent(),/空きがありません/);if(width<500)await panel.click();
  // Three 7-character values, a short call sign, and short name exercise the largest width growth.
  state=structuredClone(original);
  const multi=record('seven',group,'X',nav?'113.125':'118.125');
  multi.values=[{frequency:nav?'113.125':'118.125',note:'X'},{frequency:nav?'114.225':'119.225',note:'Y'},{frequency:nav?'115.325':'120.325',note:'Z'}];
  state.master.push(multi);state.projects[0].layout=projectLayout(group,[['seven',0],['b',100]]);
  await ctx.close();[ctx,p]=await context(width,height,width<500);await ready(p);menu=p.locator('#projectMenu');lane=p.locator('#freq [data-group="'+group+'"] .stationList');
  await open();const multiGeometry=await p.evaluate(()=>{
   const card=document.querySelector('#freq .freqStation[data-key="seven-pos"]'),board=document.querySelector('#frequencyEditBoard .freqStation[data-key="seven-pos"]');
   const before=card.offsetWidth,entries=[...card.querySelectorAll('.frequency')].map(cell=>{
    const ink=cell.querySelector('.frequencyInk'),r=cell.getBoundingClientRect(),i=ink.getBoundingClientRect();
    return {font:parseFloat(getComputedStyle(ink).fontSize),fit:i.left>=r.left-.5&&i.right<=r.right+.5,scale:getComputedStyle(ink).transform}
   });
   const style=document.createElement('style');style.textContent='.freqEntry .frequency.enlargedFrequency{display:block!important;width:auto!important;overflow:visible!important}.freqEntry .frequencyInk{font-size:inherit!important;line-height:inherit!important;transform:none!important}';document.head.append(style);const old=card.offsetWidth;style.remove();
   return {before,old,edit:board.offsetWidth,height:card.offsetHeight,lane:card.parentElement.clientHeight,entries};
  });
  assert.equal(multiGeometry.before,multiGeometry.old);assert.equal(multiGeometry.before,multiGeometry.edit);
  assert(multiGeometry.height<=multiGeometry.lane);assert(multiGeometry.entries.every(e=>Math.abs(e.font-14.667)<.1&&e.fit&&e.scale!=='none'));
  assert.equal(await lane.locator('.freqStation.bad').count(),0);
  if(width===1440){
   const editorCard=p.locator('#frequencyEditBoard .freqStation[data-key="seven-pos"]');
   const editorTail=p.locator('#frequencyEditBoard .freqStation[data-key="b-pos"]');
   await editorCard.scrollIntoViewIfNeeded();const start=await editorCard.boundingBox(),target=await editorTail.boundingBox();
   const oldPositions=await positions();
   await p.mouse.move(start.x+start.width/2,start.y+start.height/2);await p.mouse.down();
   await p.mouse.move(target.x+target.width/2,start.y+start.height/2,{steps:8});await p.mouse.up();
   const dragged=await positions();assert(dragged[0].left>oldPositions[0].left);
   assert.deepEqual(dragged[1],oldPositions[1]);assert(dragged[0].right+7<=dragged[1].left);
   assert.equal(await lane.locator('.freqStation.bad').count(),0);
   await p.locator('#masterOpen').click();
   await p.locator('#masterRows button').filter({has:p.locator('.masterRecordName').getByText('X',{exact:true})}).click();
   assert.equal(await p.locator('#masterSample .frequencyInk').count(),3);
   assert(await p.locator('#masterSample .frequencyInk').evaluateAll(es=>es.every(e=>Math.abs(parseFloat(getComputedStyle(e).fontSize)-14.667)<.1)));
   await p.locator('#masterClose').click();
  }
  if(width===393&&group==='COM1'){
   await p.locator('#masterOpen').click();
   assert.equal(await p.locator('#masterSample').isVisible(),false);
   await p.setViewportSize({width:900,height:760});
   await p.waitForFunction(()=>document.querySelector('#masterSample .frequencyInk')&&document.querySelector('#masterSample').getClientRects().length);
   assert(await p.locator('#masterSample .frequencyInk').evaluateAll(es=>es.every(e=>Math.abs(parseFloat(getComputedStyle(e).fontSize)-14.667)<.1)));
   await p.locator('#masterClose').click();
  }
  await ctx.close();console.log('right-to-left gap search, leading gap, insufficient room, duplicate, save/reload, '+group+' '+width);
 }
}
assert.deepEqual(errors,[]);await browser.close();
