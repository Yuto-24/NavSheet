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



for(const [w,h] of [[1440,900],[1024,768],[768,1024],[393,760],[320,640]]){
 state=structuredClone(fixture);state.projects[0].name='TEST A';state.projects[0].fields[1]='2027.    .    ';state.projects.push({...structuredClone(state.projects[0]),id:'project-b',name:'TEST B',updatedAt:'2027-01-02T00:00:00Z',dep:'ZZBB',arr:'ZZAA',fields:['OTHER PILOT','2028.    .    '],layout:[]},{...structuredClone(state.projects[0]),id:'project-c',name:'TEST C',updatedAt:'2026-12-31T00:00:00Z',dep:'ZZCC',arr:'ZZDD',fields:['THIRD PILOT','2026.    .    '],layout:[]});
 const [ctx,p]=await context(w,h,w<500);await ready(p);p.removeAllListeners('dialog');let decisions=[],approve=false;p.on('dialog',async d=>{decisions.push(d.message());await(approve?d.accept():d.dismiss())});
 const menu=p.locator('#projectMenu'),panel=p.locator('#projectPanel'),rows=p.locator('[data-project-open]'),order=()=>rows.evaluateAll(a=>a.map(x=>x.dataset.projectOpen)),dir=p.locator('#projectDirection'),first=p.locator('.saved-project-toggle').first();
 assert(!await panel.isVisible());await menu.click();assert(await panel.isVisible());const dimensions=await p.evaluate(()=>[...document.querySelectorAll('.projectOrders label')].map(e=>{const r=e.getBoundingClientRect(),s=e.querySelector('span'),sr=s.getBoundingClientRect(),t=document.createRange();t.selectNodeContents(s);const tr=t.getBoundingClientRect();return {w:r.width,text:s.textContent,fit:tr.left>=sr.left&&tr.right<=sr.right,center:Math.abs((tr.left+tr.right)/2-(sr.left+sr.right)/2)}}));assert.equal(dimensions.length,3);assert(Math.max(...dimensions.map(x=>x.w))-Math.min(...dimensions.map(x=>x.w))<=.1);assert(dimensions.every(x=>x.fit&&x.center<=.1));console.log('equal segment sizes',w,JSON.stringify(dimensions));assert.equal(await p.locator('#projectSelect').count(),0);assert.deepEqual(await order(),['project-b','project-a','project-c']);assert.equal(await p.locator('.saved-project-group').count(),2);assert.equal(await first.locator('.saved-project-pair').textContent(),'ZZAA ↔ ZZBB');assert.equal(await first.locator('.saved-project-count').textContent(),'2件');await first.click();assert.equal(await p.locator('[data-project-open=project-a]').isVisible(),false);await first.click();
 await dir.click();assert.deepEqual(await order(),['project-a','project-b','project-c']);await p.locator('label:has(input[value=year])').click();assert.equal(await p.locator('.saved-project-group').count(),0);assert.deepEqual(await order(),['project-c','project-a','project-b']);await dir.click();assert.deepEqual(await order(),['project-b','project-a','project-c']);
 await p.locator('label:has(input[value=updated])').click();assert.deepEqual(await order(),['project-b','project-a','project-c']);await dir.click();assert.deepEqual(await order(),['project-c','project-a','project-b']);
 await p.locator('[data-project-open=project-a]').click();assert(!await panel.isVisible());assert.equal(await p.locator('#pilotName').inputValue(),'TEST PILOT');
 await p.locator('#pilotName').fill('UNSAVED PILOT');await menu.click();assert.equal(await p.locator('[data-project-open][aria-current=true]').getAttribute('data-project-open'),'project-a');await p.locator('[data-project-open=project-b]').click();assert.equal(decisions.length,1);assert.equal(await p.locator('#pilotName').inputValue(),'UNSAVED PILOT');assert(await panel.isVisible());
 approve=true;await p.locator('[data-project-delete=project-b]').click();await p.waitForFunction(()=>!document.querySelector('.work').inert);assert.equal(decisions.length,2);assert.equal(state.projects.length,2);assert(!state.projects.some(x=>x.id==='project-b'));assert.equal(await p.locator('#pilotName').inputValue(),'UNSAVED PILOT');assert.equal(await p.locator('#projectMark').textContent(),'未保存');
 await menu.press('Escape');assert(!await panel.isVisible());await p.locator('#saveProject').click();await p.waitForFunction(()=>document.querySelector('#projectMark').textContent==='保存済み');assert.equal(state.projects[0].fields[0],'UNSAVED PILOT');
 await menu.click();await p.locator('label:has(input[value=name])').click();const fit=await p.evaluate(()=>{const r=document.querySelector('#projectPanel').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&[...document.querySelectorAll('.toolbar button')].filter(b=>b.getBoundingClientRect().width).every(b=>b.getBoundingClientRect().right<=innerWidth+1)});assert(fit);
 await p.screenshot({path:'test-results/project-menu-'+w+'.png'});await ctx.close();console.log('current project list / direct open / all sorts / group / cancel load / delete other / dirty preserved / bounds',w)
}
assert.deepEqual(errors,[]);await browser.close();
