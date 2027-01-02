import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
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
async function fit(page){
 return page.evaluate(()=>{
  const paper=document.querySelector('#paper'), preview=document.querySelector('.preview'), toolbar=document.querySelector('.toolbar');
  const r=paper.getBoundingClientRect(),p=preview.getBoundingClientRect();
  return {paper:[r.x,r.y,r.width,r.height],preview:[p.x,p.y,p.width,p.height],natural:[paper.offsetWidth,paper.offsetHeight],
   contained:r.x>=p.x-.5&&r.y>=p.y&&r.right<=p.right+.5&&r.bottom<=p.bottom+.5,
   toolbar:toolbar.getBoundingClientRect().height,left:document.querySelector('.editor').getBoundingClientRect().width,
   pageScroll:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],
   body:document.body.getBoundingClientRect().width,fields:document.querySelectorAll('#paper [data-field]').length};
 })
}


for(const [width,height] of [[1440,900],[393,760]]){
 state=structuredClone(fixture);const [c,p]=await context(width,height,width<500);let dialogs=0;p.on('dialog',()=>dialogs++);
 await ready(p);await p.locator('#projectMenu').click();await p.locator('[data-project-open="project-a"]').click();if(width<500)await p.locator('#panelToggle').click();
 await p.locator('#searchMaster').fill('OTHER TEST');await p.locator('#picker .masterPick').first().getByRole('button',{name:'COM1'}).click();
 if(width<500)await p.locator('#panelToggle').click();
 await p.locator('#pilotName').fill('TEST NAME');await p.locator('#flightDate').fill('2029');


 const before=await p.evaluate(()=>({fields:[...document.querySelectorAll('#paper [data-field]')].map(x=>x.textContent),cards:[...document.querySelectorAll('#freq .freqStation')].map(x=>[x.dataset.key,x.offsetLeft]),project:document.querySelector('[data-project-open][aria-current=true]')?.dataset.projectOpen}));
 assert.equal(before.cards.length,2);
 if(width<500)await p.locator('#panelToggle').click();
 await p.locator('#dep').fill('ZZCC');await p.locator('#dep').press('Tab');await p.locator('#arr').fill('ZZDD');await p.locator('#arr').press('Tab');
 if(width<500)await p.locator('#panelToggle').click();
 const after=await p.evaluate(()=>({fields:[...document.querySelectorAll('#paper [data-field]')].map(x=>x.textContent),cards:[...document.querySelectorAll('#freq .freqStation')].map(x=>[x.dataset.key,x.offsetLeft]),project:document.querySelector('[data-project-open][aria-current=true]')?.dataset.projectOpen}));
 assert.deepEqual(after,before);assert.equal(dialogs,0);assert.equal(await p.locator('#paperDep').textContent(),'ZZCC');assert.equal(await p.locator('#paperArr').textContent(),'ZZDD');
 assert.equal(await p.locator('#selectedRows .chosenEdit').count(),0);const names=await p.locator('#selectedRows .chosenTitle').allTextContents();assert(names.every(x=>!x.includes('118.123')&&!x.includes('120.234')));
 await p.locator('#print').click();await p.pdf({path:'test-results/route-preserve-'+width+'.pdf',preferCSSPageSize:true});await p.locator('#backFromPrint').click();
 await p.locator('#saveProject').click();await waitSaved(p);assert.equal(state.projects.length,1);assert.equal(state.projects[0].id,'project-a');assert.equal(state.projects[0].dep,'ZZCC');assert.equal(state.projects[0].arr,'ZZDD');assert.deepEqual(state.projects[0].fields,before.fields);assert.equal(state.projects[0].layout.length,2);
 await p.reload();await p.waitForFunction(()=>!document.querySelector('.work').inert);assert.equal(await p.locator('#freq .freqStation').count(),2);assert.equal(await p.locator('#pilotName').inputValue(),'TEST NAME');await c.close();
 console.log('route change preserve same project / 508 fields / 2 cards '+width);
}
for(const [width,height] of [[1440,900],[393,760],[320,640]]){
 state=structuredClone(fixture);
 for(const [id,name,frequency] of [['a','A','121.1'],['b','B','121.2'],['c','C','121.3'],['d','D','121.4'],['dup','DUP','121.3']])state.master.push({id,type:'COM',comGroup:'COM1',name,airports:[],memo:'synthetic',values:[{frequency,note:name}]});
 state.projects[0].layout=[{key:'a-pos',masterId:'a',group:'COM1',x:15},{key:'b-pos',masterId:'b',group:'COM1',x:45}];
 state.projects.push({...structuredClone(state.projects[0]),id:'edge',name:'Edge',layout:[{key:'b-edge',masterId:'b',group:'COM1',x:100}]});
 const [c,p]=await context(width,height,width<500);await ready(p);
 const menu=p.locator('#projectMenu'),panel=p.locator('#panelToggle'),group=p.locator('#selectedRows .chosenGroup').first();
 const locations=()=>p.locator('#freq [data-group=COM1] .freqStation').evaluateAll(cards=>cards.map(e=>({key:e.dataset.key,name:e.querySelector('.name').textContent,left:e.offsetLeft,right:e.offsetLeft+e.offsetWidth})));
 const add=async(name)=>{if(width<500)await panel.click();await p.locator('#searchMaster').fill(name);const row=p.locator('#picker .masterPick').filter({has:p.locator('.masterRecordName').getByText(name,{exact:true})});await row.getByRole('button',{name:'COM1',exact:true}).click();if(width<500)await panel.click()};
 await menu.click();await p.locator('[data-project-open=project-a]').click();const before=await locations();assert.equal(before.length,2);
 await add('C');const after=await locations();assert.equal(after.length,3);assert.deepEqual(after.slice(0,2),before);assert(after[2].left>=before[1].right+7);assert.deepEqual(await group.locator('.chosenTitle').allTextContents(),['A','B','C']);await p.screenshot({path:'test-results/frequency-append-'+width+'.png'});
 await add('DUP');assert.deepEqual(await locations(),after);assert.equal(await p.locator('#duplicateNotice').isVisible(),width>=500);
 await p.locator('#saveProject').click();await waitSaved(p);assert.deepEqual(state.projects[0].layout.slice(0,2),[{key:'a-pos',masterId:'a',group:'COM1',x:15},{key:'b-pos',masterId:'b',group:'COM1',x:45}]);assert.equal(state.projects[0].layout[2].masterId,'c');
 await menu.click();await p.locator('[data-project-open=edge]').click();const edge=await locations();assert.equal(edge.length,1);await add('D');const leading=await locations();assert.equal(leading.length,2);assert.deepEqual(leading.slice(0,1),edge);assert.equal(leading[1].left,0);assert.ok(leading[1].right+7<=edge[0].left);assert.deepEqual(await group.locator('.chosenTitle').allTextContents(),['D','B']);
 // Empty COM2 row still starts at the left edge.
 if(width<500)await panel.click();await p.locator('#searchMaster').fill('TEST TO');await p.locator('#picker .masterPick').filter({has:p.locator('.masterRecordName').getByText('TEST TO',{exact:true})}).getByRole('button',{name:'COM2'}).click();if(width<500)await panel.click();
 assert.equal(await p.locator('#freq [data-group=COM2] .freqStation').evaluate(e=>e.offsetLeft),0);assert.equal(await p.locator('#freq .freqStation.bad').count(),0);
 await c.close();console.log('append right / keep A,B / selected order / duplicate and leading-gap fallback / empty lane',width)
}
for(const [width,height] of [[1440,900],[393,760]]){
 state=structuredClone(fixture);const [c,p]=await context(width,height,width<500);await ready(p);
 await p.locator('#projectMenu').click();await p.locator('[data-project-open=project-a]').click();
 if(width<500)await p.locator('#panelToggle').click();
 await p.locator('#searchMaster').fill('TEST');
 const type=k=>p.locator('#picker details[data-kind="'+k+'"]');
 const open=k=>type(k).evaluate(e=>e.open);
 assert(await open('COM1'));assert(await open('COM2'));assert(await open('NAV'));
 await type('COM2').locator('summary').click();await type('NAV').locator('summary').click();
 assert.equal(await open('COM2'),false);assert.equal(await open('NAV'),false);
 const previous=await p.locator('#freq [data-group=COM1] .freqStation').evaluate(e=>[e.dataset.key,e.offsetLeft,e.offsetWidth]);
 await type('COM1').getByRole('button',{name:'COM1',exact:true}).click();
 assert.equal(await open('COM2'),false);assert.equal(await open('NAV'),false);
 const cards=await p.locator('#freq [data-group=COM1] .freqStation').evaluateAll(es=>es.map(e=>[e.dataset.key,e.offsetLeft,e.offsetWidth]));
 assert.equal(cards.length,2);assert.deepEqual(cards[0],previous);assert(cards[1][1]>=previous[1]+previous[2]+7);
 await type('NAV').locator('summary').click();assert(await open('NAV'));
 await type('NAV').filter({has:p.getByText('TEST NAV',{exact:true})}).locator('.masterPick').filter({has:p.getByText('TEST NAV',{exact:true})}).getByRole('button',{name:'NAV1',exact:true}).click();
 assert.equal(await open('COM2'),false);assert(await open('NAV'));assert.equal(await p.locator('#freq [data-group=NAV1] .freqStation').count(),1);
 if(width<500)await p.locator('#panelToggle').click();
 assert.deepEqual(await p.locator('#selectedRows .chosenGroup').first().locator('.chosenTitle').allTextContents(),['TEST FROM','OTHER TEST']);
 await c.close();console.log('preserve collapsed picker groups through add during search',width)
}
// Desktop keyboard: only the selected placement, no master deletion.
{
 state=structuredClone(fixture);const source=state.projects[0];
 source.layout.push({key:'com2-pos',masterId:'com-to',group:'COM2',x:21},{key:'nav1-pos',masterId:'nav-general',group:'NAV1',x:17},{key:'nav2-pos',masterId:'nav-general',group:'NAV2',x:24});
 const original=structuredClone(state);const [c,p]=await context(1440,900);await ready(p);
 const menu=p.locator('#projectMenu'),card=k=>p.locator('#frequencyEditBoard .freqStation[data-key="'+k+'"]'),row=k=>p.locator('#selectedRows .chosenRow[data-key="'+k+'"]');
 const placements=()=>p.locator('#freq .freqStation').evaluateAll(es=>es.map(e=>[e.dataset.key,e.offsetLeft]));
 await menu.click();await p.locator('[data-project-open=project-a]').click();
 const before=await placements(),w0=writes;
 assert.equal(before.length,4);assert.equal(await p.locator('#frequencyEditBoard .freqStation.active').count(),0);
 await p.keyboard.press('Delete');assert.deepEqual(await placements(),before);
 await card('existing-freq').focus();assert(await card('existing-freq').evaluate(e=>e.classList.contains('active')));
 for(const mod of ['Control','Alt','Meta','Shift']){await p.keyboard.press(mod+'+Delete');assert.deepEqual(await placements(),before)}
 for(const extra of [{isComposing:true},{keyCode:229},{repeat:true}]){
  await card('existing-freq').dispatchEvent('keydown',{key:'Delete',bubbles:true,cancelable:true,...extra});assert.deepEqual(await placements(),before);
 }
 await p.locator('#pilotName').fill('AB');await p.locator('#pilotName').evaluate(e=>e.setSelectionRange(0,0));await p.keyboard.press('Delete');
 assert.equal(await p.locator('#pilotName').inputValue(),'B');assert.deepEqual(await placements(),before);
 await p.locator('#searchMaster').fill('TEST');await p.keyboard.press('Delete');assert.deepEqual(await placements(),before);
 await p.locator('#picker summary').first().focus();await p.keyboard.press('Delete');assert.deepEqual(await placements(),before);
 await menu.click();await p.locator('[data-project-open=project-a]').focus();await p.keyboard.press('Delete');assert.deepEqual(await placements(),before);await menu.press('Escape');
 await p.locator('#infoOpen').click();await p.keyboard.press('Delete');assert.deepEqual(await placements(),before);await p.locator('#infoClose').click();
 await p.locator('#masterOpen').click();await p.keyboard.press('Delete');assert.deepEqual(await placements(),before);await p.locator('#masterClose').click();
 await p.locator('#print').click();await p.keyboard.press('Delete');assert.deepEqual(await placements(),before);
 const paperField=p.locator('#paper [contenteditable]').first();await paperField.focus();await p.keyboard.press('Delete');assert.deepEqual(await placements(),before);await p.locator('#backFromPrint').click();
 assert.equal(writes,w0);
 await card('existing-freq').focus();await p.keyboard.press('Delete');
 assert.deepEqual(await placements(),before.filter(x=>x[0]!=='existing-freq'));
 assert.equal(await p.locator('#frequencyEditBoard .freqStation.active').count(),0);assert.equal(writes,w0);assert.equal(await p.locator('#projectMark').textContent(),'未保存');
 await p.keyboard.press('Delete');assert.equal((await placements()).length,3);
 await row('nav1-pos').locator('.chosenTitle').click();await p.keyboard.press('Delete');
 assert.deepEqual(await placements(),before.filter(x=>!['existing-freq','nav1-pos'].includes(x[0])));assert.equal(await card('nav2-pos').count(),1);
 await row('com2-pos').locator('.chosenRemove').click();assert.deepEqual(await placements(),before.filter(x=>x[0]==='nav2-pos'));
 assert.deepEqual(state,original);await p.locator('#saveProject').click();await waitSaved(p);
 assert.deepEqual(state.master,original.master);assert.deepEqual(state.templates,original.templates);assert.deepEqual(state.projects[0].layout,original.projects[0].layout.filter(x=>x.key==='nav2-pos'));
 await p.reload();await p.waitForFunction(()=>!document.querySelector('.work').inert);assert.deepEqual(await placements(),before.filter(x=>x[0]==='nav2-pos'));
 await c.close();console.log('Delete selected COM/NAV placement / guards / existing remove / save reload / masters retained');
}
// Standard names follow airport changes without replacing independently named routes.
for(const [width,height] of [[1440,900],[393,760]]){
 state=structuredClone(fixture);state.projects[0].name='AA→BB';
 state.projects.push({...structuredClone(state.projects[0]),id:'custom',name:'CUSTOM ROUTE'});
 state.projects.push({...structuredClone(state.projects[0]),id:'numbered-copy',name:'AA→BB（複製） 2'});
 const original=structuredClone(state);const [c,p]=await context(width,height,width<500);await ready(p);
 const menu=p.locator('#projectMenu'),panel=p.locator('#panelToggle'),showName=()=>p.locator('#projectMenuName').textContent();
 const route=async(id)=>{await menu.click();await p.locator('[data-project-open="'+id+'"]').click()};
 const airports=async(from,to)=>{if(width<500)await panel.click();await p.locator('#dep').fill(from);await p.locator('#dep').press('Tab');await p.locator('#arr').fill(to);await p.locator('#arr').press('Tab');if(width<500)await panel.click()};
 const snapshot=()=>p.evaluate(()=>({fields:[...document.querySelectorAll('#paper [data-field]')].map(e=>e.textContent),cards:[...document.querySelectorAll('#freq .freqStation')].map(e=>[e.dataset.key,e.offsetLeft])}));
 const save=async()=>{await p.locator('#saveProject').click();await waitSaved(p)};
 await route('project-a');assert.equal(await showName(),'AA→BB');const before=await snapshot(),w0=writes;
 await airports('zzAA','ZZBB');assert.equal(await showName(),'AA→BB');assert.equal(await p.locator('#projectMark').textContent(),'保存済み');
 await airports('ZZCC','ZZBB');assert.equal(await showName(),'CC→BB');assert.deepEqual(await snapshot(),before);assert.equal(writes,w0);
 await airports('','ZZBB');assert.equal(await showName(),'CC→BB');assert(await p.locator('#saveProject').isDisabled());
 await p.reload();await p.waitForFunction(()=>!document.querySelector('.work').inert);assert.equal(await showName(),'CC→BB');
 await airports('ZZDD','ZZBB');assert.equal(await showName(),'DD→BB');assert.deepEqual(await snapshot(),before);await save();
 assert.equal(state.projects[0].id,'project-a');assert.equal(state.projects[0].name,'DD→BB');assert.equal(state.projects[0].dep,'ZZDD');assert.deepEqual(state.projects[0].layout,original.projects[0].layout);
 await p.reload();await p.waitForFunction(()=>!document.querySelector('.work').inert);assert.equal(await showName(),'DD→BB');
 await airports('ZZDD','ZZCC');assert.equal(await showName(),'DD→CC');await save();
 await menu.click();await p.locator('[data-project-duplicate=project-a]').click();await waitSaved(p);assert.equal(await showName(),'DD→CC（複製）');
 const copy=state.projects.find(q=>q.name==='DD→CC（複製）');assert(copy);
 await airports('ZZEE','ZZCC');assert.equal(await showName(),'EE→CC（複製）');await save();
 assert.equal(state.projects.find(q=>q.id===copy.id).name,'EE→CC（複製）');assert.equal(state.projects[0].name,'DD→CC');
 await route('numbered-copy');assert.equal(await showName(),'AA→BB（複製） 2');
 await airports('ZZAA','ZZEE');assert.equal(await showName(),'AA→EE（複製） 2');await save();
 await route('custom');const custom=await snapshot();await airports('ZZEE','ZZFF');assert.equal(await showName(),'CUSTOM ROUTE');assert.deepEqual(await snapshot(),custom);await save();
 assert.equal(state.projects.find(q=>q.id==='custom').name,'CUSTOM ROUTE');assert.deepEqual(state.master,original.master);assert.deepEqual(state.templates,original.templates);
 await p.locator('#newProject').click();assert.equal(await showName(),'FM→FK');await airports('ZZFF','ZZAA');assert.equal(await showName(),'FF→AA');
 await menu.click();await p.locator('#projectName').fill('MY EXPLICIT NAME');await menu.press('Escape');await airports('ZZBB','ZZAA');assert.equal(await showName(),'MY EXPLICIT NAME');
 await c.close();console.log('standard route name sync / incomplete ICAO reload / saved duplicate suffix / custom name / preserved fields',width);
}
// A user-supplied suffix after the standard prefix survives route changes and duplication.
for(const [w,h] of [[1440,900],[393,760]]){
 state=structuredClone(fixture);state.projects[0].name='AA→BB (draft)';
 state.projects.push({...structuredClone(state.projects[0]),id:'saved-copy',name:'AA→BB（via TEST）（複製） 2'});
 state.projects.push({...structuredClone(state.projects[0]),id:'no-delimiter',name:'AA→BBcustom'});
 state.projects.push({...structuredClone(state.projects[0]),id:'wrong-base',name:'ZZ→YY (draft)'});
 const original=structuredClone(state);const [c,p]=await context(w,h,w<500);await ready(p);
 const menu=p.locator('#projectMenu'),panel=p.locator('#panelToggle'),name=()=>p.locator('#projectMenuName').textContent();
 const change=async(to)=>{if(w<500)await panel.click();await p.locator('#arr').fill(to);await p.locator('#arr').press('Tab');if(w<500)await panel.click()};
 const save=async()=>{await p.locator('#saveProject').click();await waitSaved(p)};
 const load=async(id)=>{await menu.click();await p.locator('[data-project-open="'+id+'"]').click()};
 const reload=async()=>{await p.reload();await p.waitForFunction(()=>!document.querySelector('.work').inert)};
 await menu.click();await p.locator('[data-project-duplicate=project-a]').click();await waitSaved(p);assert.equal(await name(),'AA→BB (draft)（複製）');
 const copy=state.projects.find(x=>x.name==='AA→BB (draft)（複製）');assert(copy);
 const before=await p.locator('#freq .freqStation').evaluateAll(es=>es.map(e=>[e.dataset.key,e.offsetLeft]));
 await change('ZZCC');assert.equal(await name(),'AA→CC (draft)（複製）');assert.equal(await p.locator('#paperArr').textContent(),'ZZCC');
 await change('');assert.equal(await name(),'AA→CC (draft)（複製）');assert(await p.locator('#saveProject').isDisabled());await reload();assert.equal(await name(),'AA→CC (draft)（複製）');
 await change('ZZDD');assert.equal(await name(),'AA→DD (draft)（複製）');assert.deepEqual(await p.locator('#freq .freqStation').evaluateAll(es=>es.map(e=>[e.dataset.key,e.offsetLeft])),before);await save();await reload();assert.equal(await name(),'AA→DD (draft)（複製）');
 assert.deepEqual(state.projects.find(x=>x.id==='project-a'),original.projects[0]);assert.equal(state.projects.find(x=>x.id===copy.id).arr,'ZZDD');
 await load('saved-copy');await change('ZZCC');assert.equal(await name(),'AA→CC（via TEST）（複製） 2');await save();
 await load('no-delimiter');await change('ZZDD');assert.equal(await name(),'AA→BBcustom');await save();
 await load('wrong-base');await change('ZZDD');assert.equal(await name(),'ZZ→YY (draft)');await save();
 assert.deepEqual(state.master,original.master);assert.deepEqual(state.templates,original.templates);await c.close();
 console.log('standard-prefix suffix duplicate / incomplete-code reload / saved custom suffix / delimiter and mismatched-prefix guards',w);
}
assert.deepEqual(errors,[]);await browser.close();
