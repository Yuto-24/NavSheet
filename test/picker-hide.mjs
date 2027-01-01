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
 state=structuredClone(fixture);const [c,p]=await context(width,height,width<500);await ready(p);
 if(width<500)await p.locator('#panelToggle').click();
 await p.locator('#searchMaster').fill('TEST NAV');
 const candidate=p.locator('#picker .masterPick').filter({has:p.locator('.masterRecordName').getByText('TEST NAV',{exact:true})});assert.equal(await candidate.count(),1);
 assert.equal(await candidate.getByRole('button',{name:'NAV1',exact:true}).count(),1);assert.equal(await candidate.getByRole('button',{name:'NAV2',exact:true}).count(),1);
 await candidate.getByRole('button',{name:'NAV1',exact:true}).click();assert.equal(await candidate.count(),1);assert.equal(await candidate.getByRole('button',{name:'NAV1',exact:true}).count(),0);assert.equal(await candidate.getByRole('button',{name:'NAV2',exact:true}).count(),1);
 await candidate.getByRole('button',{name:'NAV2',exact:true}).click();assert.equal(await candidate.count(),0);
 if(width<500)await p.locator('#panelToggle').click();
 await p.locator('#selectedRows .chosenGroup').nth(2).locator('.chosenRemove').click();
 if(width<500)await p.locator('#panelToggle').click();
 assert.equal(await candidate.count(),1);assert.equal(await candidate.getByRole('button',{name:'NAV1',exact:true}).count(),1);assert.equal(await candidate.getByRole('button',{name:'NAV2',exact:true}).count(),0);
 await p.locator('#searchMaster').fill('OTHER TEST');const com=p.locator('#picker .masterPick').filter({has:p.locator('.masterRecordName').getByText('OTHER TEST',{exact:true})});assert.equal(await com.count(),1);await com.getByRole('button',{name:'COM1',exact:true}).click();assert.equal(await com.count(),0);
 if(width<500)await p.locator('#panelToggle').click();await p.locator('#selectedRows .chosenGroup').first().locator('.chosenRemove').click();
 if(width<500)await p.locator('#panelToggle').click();assert.equal(await com.count(),1);
 await p.locator('#searchMaster').fill('');assert.equal(await p.locator('#picker .placementCount').count(),0);
 await c.close();console.log('candidate per-lane hide / restore / independent group '+width);
}
assert.deepEqual(errors,[]);await browser.close();
