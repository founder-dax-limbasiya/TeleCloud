import assert from "node:assert/strict";
import { request } from "node:https";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const [phase,certFile]=process.argv.slice(2);
assert.ok(["before-restart","after-restart","check-live"].includes(phase));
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

} else if(phase==="check-live"){
  const subscriber=await signIn("owner@example.test");
  assert.notEqual(subscriber,cookie);
  const id="realtime-"+randomUUID();
  const abort=new AbortController();
  let buffer="",events=[];
  let wake=()=>{};
  let failed;
  const stream=request({host:"127.0.0.1",servername:"localhost",port:18443,path:base+"/events",ca,agent:false,
    signal:abort.signal,headers:{host:"localhost:18443",origin,cookie:subscriber}},res=>{
    if(res.statusCode!==200){failed=new Error("Event stream status "+res.statusCode);res.resume();wake();return;}
    res.setEncoding("utf8");
    res.on("data",part=>{
      buffer+=part;
      let end;
      while((end=buffer.indexOf("\n\n"))!==-1){
        const frame=buffer.slice(0,end);
        buffer=buffer.slice(end+2);
        const event=frame.split("\n").find(l=>l.startsWith("event: "))?.slice(7);
        const body=frame.split("\n").find(l=>l.startsWith("data: "))?.slice(6);
        if(event&&body)events.push([event,JSON.parse(body)]);
      }
      wake();
    });
    res.on("error",e=>{failed=e;wake();});
    res.on("end",()=>{failed=new Error("Event stream closed");wake();});
  });
  stream.on("error",e=>{failed=e;wake();});stream.end();
  const until=async(predicate)=>{
    const end=Date.now()+5000;
    while(Date.now()<end){
      if(failed)throw failed;
      if(events.some(predicate))return;
      await new Promise(resolve=>{
        const t=setTimeout(resolve,200);
        wake=()=>{clearTimeout(t);resolve();};
      });
    }
    throw new Error("No matching live event received");
  };
  try{
    await until(([event])=>event==="ready");
    const result=await call("PUT",base+"/records/"+id,{cookie,body:{state:"synthetic-live"},extra:{"if-none-match":"*"}});
    assert.equal(result.status,201);
    await until(([event,body])=>event==="change"&&body.key===id);
  }finally{abort.abort();}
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
