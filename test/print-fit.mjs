import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {chromium,webkit} from 'playwright';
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
let browser;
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


for(const [engine,launcher] of [['chromium',chromium],['webkit',webkit]]){
 browser=await launcher.launch({headless:true,...(engine==='chromium'?{args:['--no-sandbox','--disable-dev-shm-usage']}:{})});
 for(const [width,height] of [[1440,900],[393,760],[320,640]]){
  state=structuredClone(fixture);const [c,p]=await context(width,height,width<500);
  await ready(p);await p.locator('#projectMenu').click();await p.locator('[data-project-open="project-a"]').click();
  await p.locator('#print').click();await p.emulateMedia({media:'print'});
  const measure=()=>p.evaluate(()=>{
   const rect=e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]};
   const frame=document.querySelector('#paperFrame'), paper=document.querySelector('#paper');
   const contents=[...paper.querySelectorAll('*')].filter(e=>e.getClientRects().length).map(e=>rect(e));
   return {frame:rect(frame),paper:rect(paper),contents,clip:getComputedStyle(frame).overflow};
  });
  const after=await measure();
  const baseline=await p.addStyleTag({content:'#paperFrame {width:297mm!important;height:210mm!important;overflow:visible!important}'});
  const before=await measure();
  await baseline.evaluate(e=>e.remove());
  assert.deepEqual(after.paper,before.paper,'A4 sheet dimensions must not change');
  assert.deepEqual(after.contents,before.contents,'all printed elements retain their original dimensions and positions');
  assert.equal(after.clip,'hidden');
  assert.ok(after.frame[2]<after.paper[2]&&after.frame[3]<after.paper[3],'print frame needs margin for rounding');
  const [x,y,w,h]=after.frame;
  const right=Math.max(...after.contents.map(r=>r[0]+r[2]));
  const bottom=Math.max(...after.contents.map(r=>r[1]+r[3]));
  assert.ok(right<=x+w-1 && bottom<=y+h-3.78,'all content fits with at least 1mm lower clearance inside the safe print frame');
  const bottomMargin=(after.paper[1]+after.paper[3]-bottom)*25.4/96;
  assert.ok(bottomMargin>=8.6 && bottomMargin<9.5, 'restore original bottom print margin: '+bottomMargin);
  const geometry=()=>p.evaluate(()=>{
    const box=e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]};
    return {header:box(document.querySelector('#paper .head')),lower:[...document.querySelector('#paper .lower').children].map(box),rows:[...document.querySelectorAll('#paper .navlog tbody tr')].map(box)};
  });
  const adjusted=await geometry();
  const oldRows=await p.addStyleTag({content:'.paper .navlog td{height:5.59mm!important}'});
  const original=await geometry();await oldRows.evaluate(e=>e.remove());
  assert.deepEqual(adjusted.header,original.header,'header unchanged');
  assert.equal(adjusted.rows.length,22);
  assert.equal(original.rows.length,22);
  for (let i=0;i<22;i++){
    assert.equal(adjusted.rows[i][0],original.rows[i][0]);
    assert.equal(adjusted.rows[i][2],original.rows[i][2]);
    assert.ok(original.rows[i][3]-adjusted.rows[i][3]>0.9 && original.rows[i][3]-adjusted.rows[i][3]<1.2,'equal row height adjustment');
  }
  for (let i=0;i<adjusted.lower.length;i++){
    const a=adjusted.lower[i], b=original.lower[i];
    assert.deepEqual([a[0],a[2],a[3]],[b[0],b[2],b[3]],'lower panel width/height/x unchanged');
    assert.ok(b[1]-a[1]>21 && b[1]-a[1]<24,'lower panel moves vertically only');
  }
  const tableGeometry=await p.evaluate(()=>{
   const paper=document.querySelector('#paper'),bounds=e=>e.getBoundingClientRect(),r=bounds(paper);
   return {rows:[...paper.querySelectorAll('.navlog tbody tr')].map(e=>bounds(e).height),lowerHeight:bounds(paper.querySelector('.lower')).height,updatedTop:bounds(paper.querySelector('.updated')).top-r.top, pilotGap:bounds(paper.querySelector('.pilot')).top-bounds(paper.querySelector('.updated')).bottom, atis:[...paper.querySelectorAll('.atisRow>span:first-child')].map(e=>{const range=document.createRange();range.selectNodeContents(e);const t=range.getBoundingClientRect(),r=bounds(e);return (t.top+t.bottom-r.top-r.bottom)/2})};
  });
  assert.equal(tableGeometry.rows.length,22);assert(tableGeometry.rows.every(n=>n>=19.9&&n<=20.3));
  assert(Math.max(...tableGeometry.rows)-Math.min(...tableGeometry.rows)<.15,'all writable rows remain equal height');
  assert(Math.abs(tableGeometry.lowerHeight-200.31)<1,'lower panels retain their original height');
  assert(tableGeometry.atis.every(d=>Math.abs(d)<2),'ATIS row labels vertically centered, including FSBO');
  assert(tableGeometry.pilotGap>=9&&tableGeometry.pilotGap<=14,'header gap reduced by one Last Update line');
  assert(tableGeometry.updatedTop>=8.5&&tableGeometry.updatedTop<=9,'last update has a small top margin');
  const pilot=await p.locator('#paper .pilot .editable').evaluate(e=>{
   const old=e.textContent;e.textContent='Long synthetic pilot name with plenty of characters';
   const measured={client:e.clientWidth,scroll:e.scrollWidth,left:e.getBoundingClientRect().left,containerLeft:e.closest('.pilot').getBoundingClientRect().left};
   e.textContent=old;return measured;
  });
  assert(pilot.scroll<=pilot.client+1 && pilot.left>=pilot.containerLeft,'long pilot name can use the free space to its left without clipping');
  // The existing invalid-print warning is positioned 3mm above the original paper edge.
  await p.locator('#paper').evaluate(e=>e.classList.add('invalid-print'));
  const warning=await p.locator('#paper').evaluate(e=>{const style=getComputedStyle(e,'::after');return [style.content,parseFloat(style.bottom)]});
  assert.notEqual(warning[0],'none');
  assert.ok(after.paper[3]-warning[1] <= after.frame[3]-1,'invalid-print warning bottom is not clipped');
  await p.locator('#paper').evaluate(e=>e.classList.remove('invalid-print'));
  console.log(engine,width,'content clearance px',Math.round(x+w-right),Math.round(y+h-bottom));
  if(engine==='chromium'){
    for(const [mode,opts] of [['css',{preferCSSPageSize:true}],['a4',{format:'A4',landscape:true,preferCSSPageSize:false,margin:{top:0,bottom:0,left:0,right:0}}]]){
      const pdf=await p.pdf({...opts,printBackground:true});
      const txt=pdf.toString('latin1');
      const pages=[...txt.matchAll(/\/Type\s*\/Page\b/g)].length;
      assert.equal(pages,1,engine+' '+width+' '+mode+' print PDF count');
    }
  }
  assert.equal(writes,0,'print should not save changes');
  await c.close();
 }
 await browser.close();
}
assert.deepEqual(errors,[]);
console.log('Print frame regression passed (6 layouts, 6 Chromium PDFs).');
