import test from 'node:test';
import assert from 'node:assert/strict';
import {handle, validState} from '../worker.mjs';
import packageMetadata from '../package.json' with { type: 'json' };

const state={master:[],templates:[],projects:[]};
const syntheticOrigin='https://navsheet.test';
const makeEnv=()=>{
  let saved=null, writes=0;
  return {env:{ALLOWED_HOST:'navsheet.test',PUBLIC_TRIAL:'true',DB:{prepare(){return {first:async()=>saved===null?null:{data:saved},bind(value){return {run:async()=>{saved=value;writes++}}}}}}},writes:()=>writes};
};
test('empty state and same-origin valid save/read',async()=>{
 const {env,writes}=makeEnv();
 assert(validState(state));
 assert.equal((await handle(new Request(syntheticOrigin+'/api/state'),env)).status,200);
 const put=new Request(syntheticOrigin+'/api/state',{method:'PUT',headers:{origin:syntheticOrigin,'content-type':'application/json'},body:JSON.stringify(state)});
 assert.equal((await handle(put,env)).status,200);
 assert.equal(writes(),1);
 const read=await handle(new Request(syntheticOrigin+'/api/state'),env);
 assert.deepEqual((await read.json()).state,state);
});
test('wrong host and protected mode deny access before storage',async()=>{
 const {env,writes}=makeEnv();
 assert.equal((await handle(new Request('https://wrong.test/api/state'),env)).status,403);
 assert.equal((await handle(new Request(syntheticOrigin+'/api/state'),{...env,PUBLIC_TRIAL:'false'},async()=>false)).status,403);
 assert.equal(writes(),0);
});
test('reject cross-origin and invalid state; body unchanged',async()=>{
 const {env,writes}=makeEnv();
 const put=(body,origin)=>new Request(syntheticOrigin+'/api/state',{method:'PUT',headers:{origin,'content-type':'application/json'},body});
 assert.equal((await handle(put(JSON.stringify(state),'https://wrong.test'),env)).status,403);
 assert.equal((await handle(put('{"master":[]}',syntheticOrigin),env)).status,400);
 assert.equal(writes(),0);
});

test('canonical and explicit legacy hosts share the same state; origin still matches each host',async()=>{
 const {env,writes}=makeEnv();
 env.LEGACY_HOST='legacy.navsheet.test';
 const legacy='https://legacy.navsheet.test';
 const result=await handle(new Request(legacy+'/api/state'),env);
 assert.equal(result.status,200);
 const input=new Request(legacy+'/api/state',{method:'PUT',headers:{origin:legacy,'content-type':'application/json'},body:JSON.stringify(state)});
 assert.equal((await handle(input,env)).status,200);
 assert.equal(writes(),1);
 const canonical=await handle(new Request(syntheticOrigin+'/api/state'),env);
 assert.deepEqual((await canonical.json()).state,state);
 assert.equal((await handle(new Request('https://unconfigured.navsheet.test/api/state'),env)).status,403);
 const cross=new Request(legacy+'/api/state',{method:'PUT',headers:{origin:syntheticOrigin,'content-type':'application/json'},body:JSON.stringify(state)});
 assert.equal((await handle(cross,env)).status,403);
 assert.equal(writes(),1);
});
test('legacy hostname is not a bypass for protected mode',async()=>{
 const {env,writes}=makeEnv();
 Object.assign(env,{LEGACY_HOST:'legacy.navsheet.test',PUBLIC_TRIAL:'false'});
 assert.equal((await handle(new Request('https://legacy.navsheet.test/api/state'),env,async()=>false)).status,403);
 assert.equal(writes(),0);
});

test('public Info version uses package version and keeps the existing notice',async()=>{
 const {env,writes}=makeEnv();
 const response=await handle(new Request(syntheticOrigin+'/'),env);
 assert.equal(response.status,200);
 const body=await response.text();
 assert(body.includes('<p id="appVersion">Version v'+packageMetadata.version+'</p>'));
 assert(body.includes('周波数は実運用前に必ず最新の公示資料と照合してください。'));
 assert(!body.includes('%%APP_VERSION%%'));
 assert.equal(writes(),0);
});
