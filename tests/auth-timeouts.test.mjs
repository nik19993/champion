import test from 'node:test';
import assert from 'node:assert/strict';
import {withAuthCheckTimeout,AuthCheckTimeoutError} from '../lib/auth/check-timeout.ts';
import {createAuthFetch} from '../lib/supabase/auth-fetch.ts';

test('read-side auth checks resolve/reject normally and time out instead of waiting forever',async()=>{
 assert.equal(await withAuthCheckTimeout(Promise.resolve('ready'),10),'ready');
 const error=new Error('original');
 await assert.rejects(withAuthCheckTimeout(Promise.reject(error),10),value=>value===error);
 await assert.rejects(withAuthCheckTimeout(new Promise(()=>{}),10),AuthCheckTimeoutError);
});
test('a lost Auth HTTP request is aborted so its owner can release the form',async()=>{
 let seen;
 const base=async(input,init)=>{seen=init.signal;return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true}));};
 const fetch=createAuthFetch(base,10);
 await assert.rejects(fetch('https://synthetic.supabase.co/auth/v1/token',{method:'POST'}),error=>error.name==='TimeoutError');
 assert.equal(seen.aborted,true);
});
test('a caller cancellation is preserved for both Request objects and explicit signals',async()=>{
 for(const requestObject of [false,true]){
  const controller=new AbortController();
  const base=async(input,init)=>new Promise((_,reject)=>{
   if(init.signal.aborted)reject(init.signal.reason);
   else init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true});
  });
  const fetch=createAuthFetch(base,100);
  const input=requestObject?new Request('https://synthetic.supabase.co/auth/v1/user',{signal:controller.signal}):'https://synthetic.supabase.co/auth/v1/user';
  const waiting=fetch(input,requestObject?undefined:{signal:controller.signal});
  controller.abort(new Error('caller cancelled'));
  await assert.rejects(waiting,/caller cancelled/);
 }
});
test('normal Auth responses retain their body, status and headers',async()=>{
 const response=new Response('{"synthetic":true}',{status:201,headers:{'content-type':'application/json','x-fixture':'ok'}});
 const fetch=createAuthFetch(async()=>response,10);
 const result=await fetch(new URL('https://synthetic.supabase.co/auth/v1/user'));
 assert.equal(result,response);assert.equal(result.status,201);assert.equal(result.headers.get('x-fixture'),'ok');
 assert.deepEqual(await result.json(),{synthetic:true});
});
test('database, Storage and relative requests preserve their original fetch behavior',async()=>{
 for(const input of ['https://synthetic.supabase.co/rest/v1/players','https://synthetic.supabase.co/storage/v1/object/upload','/relative']){
  const controller=new AbortController(),init={signal:controller.signal};let received;
  const fetch=createAuthFetch(async(url,options)=>{received={url,options};await new Promise(resolve=>setTimeout(resolve,15));return new Response('ok');},5);
  assert.equal(await(await fetch(input,init)).text(),'ok');assert.equal(received.url,input);assert.equal(received.options,init);assert.equal(controller.signal.aborted,false);
 }
});
