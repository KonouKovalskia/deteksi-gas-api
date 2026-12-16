import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { createApp } from '../src/server.js';
const origin='https://guard.example.invalid';
const legacy=randomUUID(), explicit=randomUUID(), deviceKey=randomUUID();
async function verify(t, config, expected, denied) {
 const port=41000+Math.floor(Math.random()*10000);
 const app=await createApp({env:{MODE:'live',RENDER:'true',ORIGIN:origin,PORT:String(port),KUNCI_ALAT:deviceKey,...config}});
 t.after(()=>app.close());
 await app.listen();
 function request(method, payload, csrf, cookie) {
   return new Promise((resolve,reject)=>{
     const req=http.request({host:'127.0.0.1',port,path:'/api/v1/session',method,headers:{
       Host:'guard.example.invalid','X-Forwarded-Proto':'https',Origin:origin,
       ...(payload?{'Content-Type':'application/json','X-CSRF-Token':csrf,Cookie:cookie}:{}),
     }},res=>{let body='';res.on('data',c=>body+=c);res.on('end',()=>resolve({code:res.statusCode,body:JSON.parse(body),cookie:res.headers['set-cookie']?.[0]?.split(';')[0]}));});
     req.on('error',reject);req.end(payload?JSON.stringify(payload):undefined);
   });
 }
 const signIn=async(name,password)=>{const pre=await request('GET');return request('POST',{name,password},pre.body.csrf,pre.cookie)};
 const ok=await signIn('operator',expected); assert.equal(ok.code,200); assert.equal(ok.body.role,'operator');
 assert.equal((await signIn('admin',expected)).code,401);
 assert.equal((await signIn('operator',denied)).code,401);
 assert.equal((await signIn('operator','operator-demo')).code,401);
 assert.equal(app.g.one("SELECT count(*) n FROM accounts WHERE name='pemantau'").n,0);
}
test('legacy PASSWORD_ADMIN is accepted on live and device key is rejected',t=>verify(t,{PASSWORD_ADMIN:legacy},legacy,deviceKey));
test('explicit LIVE_OPERATOR_PASSWORD takes precedence',t=>verify(t,{PASSWORD_ADMIN:legacy,LIVE_OPERATOR_PASSWORD:explicit},explicit,legacy));
