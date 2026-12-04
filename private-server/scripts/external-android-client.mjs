import assert from "node:assert/strict";
import { request } from "node:https";
import { readFileSync } from "node:fs";

const [phase,certFile]=process.argv.slice(2);
assert.ok(["before-restart","after-restart"].includes(phase));
const ca=readFileSync(certFile);
const origin="https://localhost:18443";
const base="/api/companies/orbit";
const fixture=Buffer.from([0,19,127,128,254,255,42,10]);
const saved={owner:"synthetic-user",stage:"approved",ready:true};

function call(method,path,{body,cookie,extra}={}){
  return new Promise((resolve,reject)=>{
    const encoded=body===undefined?undefined:Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body));
    const req=request({host:"127.0.0.1",servername:"localhost",port:18443,path,method,ca,agent:false,
      headers:{host:"localhost:18443",origin,...(cookie?{cookie}:{}),
        ...(encoded?{"content-type":Buffer.isBuffer(body)?"application/octet-stream":"application/json","content-length":encoded.length}:{}),...extra}},res=>{
      const chunks=[];
      res.on("data",chunk=>chunks.push(chunk));
      res.on("error",reject);
      res.on("end",()=>resolve({status:res.statusCode,headers:res.headers,bytes:Buffer.concat(chunks)}));
    });
    req.setTimeout(5000,()=>req.destroy(new Error("External HTTPS request timed out")));
    req.on("error",reject);req.end(encoded);
  });
}
async function signIn(email){
  const r=await call("POST","/api/login",{body:{email,password:"synthetic-host-scenario-pass"}});
  assert.equal(r.status,200,"external login");
  return r.headers["set-cookie"][0].split(";")[0];
}
const record=base+"/records/draft";
const file=base+"/files/sample.bin";
const cookie=await signIn("owner@example.test");
if(phase==="before-restart"){
  assert.equal((await call("PUT",record,{cookie,body:saved,extra:{"if-none-match":"*"}})).status,201);
  assert.equal((await call("PUT",file,{cookie,body:fixture,extra:{"if-none-match":"*"}})).status,201);
} else {
  const entry=await call("GET",record,{cookie});
  assert.equal(entry.status,200);
  assert.deepEqual(JSON.parse(entry.bytes).value,saved);
  const download=await call("GET",file,{cookie});
  assert.equal(download.status,200);
  assert.deepEqual(download.bytes,fixture);
  const outsider=await signIn("outsider@example.test");
  assert.equal((await call("GET",record,{cookie:outsider})).status,404);
  assert.equal((await call("GET",file,{cookie:outsider})).status,404);
}
console.log("Android external client:",phase,"passed");
