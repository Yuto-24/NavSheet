import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {chromium} from 'playwright';
mkdirSync('test-results',{recursive:true});
import {handle,validState} from '../worker.mjs';
import packageMetadata from '../package.json' with { type: 'json' };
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

const originalFixture=structuredClone(fixture);
fixture.master.push({...structuredClone(fixture.master[3]),id:'dupe',values:[{frequency:'120.2340',note:'test c'}]});
fixture.master.push({...structuredClone(fixture.master[3]),id:'different',name:'OTHER TEST 2'});
state=structuredClone(fixture);
const [c,p]=await context(1440,900); await ready(p);
assert.equal(await p.locator('#paper [data-field]').count(),508);
const beforeInfoWrites=writes;
await p.locator('#infoOpen').click();
assert(await p.locator('#infoDialog').isVisible());
assert.equal(await p.locator('#appVersion').textContent(),'Version v'+packageMetadata.version);
assert(await p.locator('#infoDialog').getByText('周波数は実運用前に必ず最新の公示資料と照合してください。',{exact:true}).isVisible());
await p.locator('#infoClose').click();
assert.equal(await p.locator('#infoDialog').isVisible(),false);assert.equal(writes,beforeInfoWrites);
assert.equal(await p.locator('#otherFields').count(),0);assert.equal(await p.locator('#workspaceModes').count(),0);assert.equal(await p.locator('#saveProjectAs').count(),0);
assert.equal(await p.locator('#paperFrame').isVisible(),false);
assert(await p.locator('#frequencyWorkspace').isVisible());
assert.equal(await p.locator('#picker .masterPick').count(),8);
await p.locator('#projectMenu').click();await p.locator('[data-project-open="project-a"]').click();
const saveButton=p.locator('#saveProject');const saveStyle=()=>saveButton.evaluate(b=>({dirty:b.classList.contains('isDirty'),background:getComputedStyle(b).backgroundColor,colour:getComputedStyle(b).color,border:getComputedStyle(b).borderColor}));const clean=await saveStyle();assert.equal(clean.dirty,false);assert.equal(clean.background,'rgb(255, 255, 255)');assert(await p.locator('#projectMark').evaluate(e=>e.getBoundingClientRect().width<=1&&getComputedStyle(e).clipPath!=='none'));assert.equal(await saveButton.getAttribute('aria-describedby'),'projectMark');assert.equal(clean.colour,clean.border);assert.deepEqual(await p.locator('.toolbar button').evaluateAll(bs=>bs.filter(b=>b.id).map(b=>b.id)),['panelToggle','projectMenu','projectDirection','saveProject','newProject','print','masterOpen','infoOpen']);

assert.equal(await p.locator('#frequencyEditBoard .freqStation').count(),1);
await p.locator('#searchMaster').fill('OTHER TEST');
assert.equal(await p.locator('#picker .masterPick').count(),3);
await p.locator('#picker .masterPick').first().getByRole('button',{name:'COM1'}).click();
assert.equal(await p.locator('#frequencyEditBoard .freqStation').count(),2);assert.equal(await p.locator('#picker .masterPick').count(),2);
await p.locator('#picker .masterPick').first().getByRole('button',{name:'COM1'}).click();
assert.equal(await p.locator('#frequencyEditBoard .freqStation').count(),2);assert(await p.locator('#duplicateNotice').isVisible());
await p.locator('#frequencyEditBoard .freqStation').last().focus();await p.keyboard.press('ArrowRight');
await p.locator('#searchMaster').fill('TEST TO');await p.locator('#picker .masterPick').first().getByRole('button',{name:'COM2'}).click();assert.equal(await p.locator('#freq [data-group=COM2] .freqStation').count(),1);

await p.locator('#pilotName').fill('EDITED SYNTHETIC');await p.locator('#flightDate').fill('2028');assert.equal(await p.locator('#projectMark').textContent(),'未保存');assert(await p.locator('#projectMark').evaluate(e=>e.getBoundingClientRect().width<=1&&getComputedStyle(e).clipPath!=='none'));const dirtyStyle=await saveStyle();assert(dirtyStyle.dirty);assert.equal(dirtyStyle.background,clean.border);assert.equal(await p.locator('.saveControl #projectMark').count(),1);
assert.equal(await p.locator('#paper [data-field="0"]').textContent(),'EDITED SYNTHETIC');

await p.locator('#print').click();
assert(await p.locator('#paperFrame').isVisible());assert(await p.locator('#backFromPrint').isVisible());
assert.equal(await p.locator('#frequencyWorkspace').isVisible(),false);
// Inspect the actual fixed-size print layout, not screen zoom. The reference uses close labels
// and continuous DATE and FROM/TO underlines while leaving all other columns unchanged.
await p.emulateMedia({media:'print'});
const header=await p.evaluate(()=>{
 const paper=document.querySelector('#paper'),head=paper.querySelector('.head'),[date,ship,from,to,...times]=head.children,pilot=paper.querySelector('.pilot>span');
 const rect=e=>e.getBoundingClientRect(),bottom=e=>parseFloat(getComputedStyle(e).borderBottomWidth);
 const dp=date.querySelector('.datePrinted'),sv=ship.querySelector('.line'),pv=pilot.querySelector('.editable'),fv=from.querySelector('.line'),tv=to.querySelector('.line');
 const gap=(key,value)=>rect(value).left-rect(key).right;
 return {gaps:[gap(date.querySelector('.headerKey'),dp),gap(ship.querySelector('.headerKey'),sv),gap(pilot.querySelector('.headerKey'),pv),gap(from.querySelector('label'),fv),gap(to.querySelector('label'),tv)],
  lineBottoms:[rect(dp).bottom,rect(sv).bottom,rect(from).bottom,rect(to).bottom],lineWidths:[bottom(dp),bottom(sv),bottom(pv),bottom(from),bottom(to)],
  pilotLabelBorder:bottom(pilot),fromToGap:rect(to).left-rect(from).right,ttlGap:rect(times[0]).left-rect(to).right,fromToInsets:[rect(from.querySelector('label')).left-rect(from).left,rect(to.querySelector('label')).left-rect(to).left],valueInsets:[pv,sv,dp.querySelector('.datePart')].map(e=>parseFloat(getComputedStyle(e).paddingLeft)),updated:paper.querySelector('.updated').textContent,dateDots:[...dp.querySelectorAll('.dateDot')].map(e=>({text:e.textContent,left:rect(e).left,right:rect(e).right})),
  dateLine:{left:rect(dp).left,right:rect(dp).right,width:rect(dp).width},dateParts:[...dp.querySelectorAll('.datePart')].map(e=>e.textContent),
  titleValues:[pv.textContent,sv.textContent,fv.textContent,tv.textContent],ratio:rect(paper).width/rect(paper).height,
  timeOffsets:times.map(e=>rect(e).left-rect(head).left),fieldCount:paper.querySelectorAll('[data-field]').length};
});
assert(header.gaps.slice(0,3).every(g=>g>=4.5&&g<=7));assert(header.gaps.slice(3).every(g=>g>=7.5&&g<=9.5));assert(header.lineWidths.every(x=>x>0));assert.equal(header.pilotLabelBorder,0);assert(header.ttlGap>=11&&header.ttlGap<=12);assert(header.fromToInsets.every(x=>x>=3.5&&x<=4.5));assert(header.valueInsets.every(x=>x>=2&&x<=3));assert.equal(header.updated,'last update: 2027/01/03');
assert(Math.max(...header.lineBottoms)-Math.min(...header.lineBottoms)<.25);assert(Math.abs(header.fromToGap)<.25);
assert.equal(header.dateDots.length,2);assert(header.dateDots.every(x=>x.text==='.'&&x.left>header.dateLine.left&&x.right<header.dateLine.right));
assert(header.dateLine.width>92&&header.dateLine.width<94);assert.deepEqual(header.dateParts,['2028','','']);
assert.deepEqual(header.titleValues,['EDITED SYNTHETIC','TEST SHIP','ZZAA','ZZBB']);assert(Math.abs(header.ratio-297/210)<.005);
assert.equal(header.fieldCount,508);assert(header.timeOffsets.every((x,i)=>Math.abs(x-[563.125,668.9375,774.75,880.5625][i])<1));
await p.emulateMedia({media:'screen'});
await p.locator('#backFromPrint').click();assert(await p.locator('#frequencyWorkspace').isVisible());
failNextWrite=true;await p.locator('#saveProject').click();await p.waitForFunction(()=>document.querySelector('#projectMark').textContent==='保存失敗');assert(await p.locator('#projectMark').evaluate(e=>e.classList.contains('statusAlert')&&e.getBoundingClientRect().width>1));await p.mouse.move(1300,850);assert((await saveStyle()).dirty);assert.equal((await saveStyle()).background,clean.border);await p.locator('#syncRetry').click();await p.waitForFunction(()=>document.querySelector('#projectMark').textContent==='保存済み');await p.mouse.move(1300,850);assert.deepEqual(await saveStyle(),clean);await waitSaved(p);
assert.equal(await p.locator('#projectMark').textContent(),'保存済み');assert.equal(state.projects[0].fields[0],'EDITED SYNTHETIC');assert.equal(state.projects[0].fields[1],'2028.    .    ');assert.equal(state.projects[0].fields[2],'TEST SHIP');assert.equal(state.projects[0].layout.length,3);assert.equal(state.projects[0].layout[0].x,10);assert.equal(state.projects[0].layout.find(i=>i.group==='COM2').x,0);
assert.equal(state.master.length,8);assert.deepEqual(state.templates,fixture.templates);
await c.close();
assert.deepEqual(errors,[]);await browser.close();console.log('PASS synthetic save, failure/retry, 508 fields and print mode');
