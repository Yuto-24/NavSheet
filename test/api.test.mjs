import test from 'node:test';
import assert from 'node:assert/strict';
import {handle, validState} from '../worker.mjs';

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
