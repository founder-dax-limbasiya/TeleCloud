import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { request } from "node:https";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { Store } from "../store.mjs";

async function portNumber(){
  const net=createServer();await new Promise((r,j)=>net.once("error",j).listen(0,"127.0.0.1",r));
  const p=net.address().port;await new Promise(r=>net.close(r));return p;
}

test("owned-host process restart and cold restore preserve company work", {timeout:20000}, async()=>{
  const dir=await mkdtemp(join(tmpdir(),"telecloud-host-"));
  const dbPath=join(dir,"live.sqlite");
  const certPath=join(dir,"cert.pem");
  const keyPath=join(dir,"key.pem");
  const email="owner@example.test";
  const password="synthetic-pilot-passphrase";
  const base="/api/companies/studio";
  const workflow=base+"/workflows/scheduled";
  const record=base+"/records/preset";
  let host;
  function ctl(args,db=dbPath) {
    return execFileSync(process.execPath,["operator.mjs",...args],{
      env:{...process.env,TC_DB:db},encoding:"utf8",stdio:"pipe"
    });
  }
  async function boot(path){
    const port=await portNumber(),origin="https://localhost:"+port;
    const proc=spawn(process.execPath,["server.mjs"],{
      env:{...process.env,TC_DB:path,TC_ORIGIN:origin,TC_BIND:"127.0.0.1",TC_PORT:String(port),TC_CERT:certPath,TC_KEY:keyPath},
      stdio:["ignore","pipe","pipe"]
    });
    host=proc;
    let log="";
    await new Promise((resolve,reject)=>{
      const alarm=setTimeout(()=>reject(new Error("Did not start: "+log)),3500);
      proc.on("error",e=>{clearTimeout(alarm);reject(e);});
      proc.on("exit",code=>{clearTimeout(alarm);if(code!==0)reject(new Error("Host quit: "+log));});
      proc.stderr.on("data",chunk=>{log+=chunk;});
      proc.stdout.on("data",chunk=>{log+=chunk;if(log.includes("TeleCloud private server:")){clearTimeout(alarm);resolve();}});
    });
    const ca=await readFile(certPath);
    const call=(method,path,body,cookie,extra={})=>new Promise((resolve,reject)=>{
      const encoded=body===undefined?undefined:JSON.stringify(body);
      const req=request({host:"127.0.0.1",servername:"localhost",port,method,path,ca,agent:false,
        headers:{host:"localhost:"+port,origin,...(cookie?{cookie}:{}),
          ...(encoded!==undefined?{"content-type":"application/json","content-length":Buffer.byteLength(encoded)}:{}),...extra}},res=>{
        let data="";res.on("data",c=>data+=c);res.on("end",()=>resolve({status:res.statusCode,data:JSON.parse(data),headers:res.headers}));
      });
      req.setTimeout(3000,()=>req.destroy(new Error("Request timed out")));req.on("error",reject);req.end(encoded);
    });
    return call;
  }
  async function stop(){
    const p=host;if(!p)return;host=null;
    if(p.exitCode!==null||p.signalCode!==null)return;
    const done=once(p,"exit");p.kill("SIGTERM");await done;
  }
  const session=x=>x.headers["set-cookie"][0].split(";")[0];
  try{
    execFileSync("sh",["scripts/local-certificate.sh",dir],{stdio:"pipe"});
    const seed=new Store(dbPath);
    seed.provision(email,"studio","write",password);
    seed.close();
    let call=await boot(dbPath);
    let cookie=session(await call("POST","/api/login",{email,password}));
    assert.equal((await call("PUT",record,{quality:720},cookie,{"if-none-match":"*"})).status,201);
    assert.equal((await call("PUT",workflow,{everyMinutes:15,steps:[{action:"copy",from:"preset",key:"backup-preset"}]},cookie)).status,200);

    const resume={company:"studio",kind:"workflow",key:"scheduled"};
    assert.equal((await call("PUT","/api/me/resume",{account:email,...resume},cookie)).status,200);

    await stop();
    // Model elapsed offline time without waiting for a real 15-minute schedule.
    const simulate=new DatabaseSync(dbPath);
    simulate.prepare("UPDATE workflows SET next_due=? WHERE company=? AND key=?").run(Date.now()-3600_000,"studio","scheduled");
    simulate.close();
    call=await boot(dbPath);
    assert.equal((await call("GET",base+"/records/backup-preset",undefined,cookie)).data.value.quality,720);
    assert.equal((await call("GET",base+"/runs",undefined,cookie)).data.runs.length,1);

    const snapshot=join(dir,"snapshot.sqlite");
    ctl(["backup",snapshot]); // Actual operator backup while the host is running.
    const current=await call("GET",record,undefined,cookie);
    assert.equal((await call("PUT",record,{quality:1080},cookie,{"if-match":current.headers.etag})).status,200);
    await stop();
    const restored=join(dir,"restored.sqlite");ctl(["restore",snapshot,restored]);
    call=await boot(restored);
    assert.equal((await call("GET",record,undefined,cookie)).status,401);
    cookie=session(await call("POST","/api/login",{email,password}));
    assert.deepEqual((await call("GET","/api/me",undefined,cookie)).data.resume,resume);
    assert.equal((await call("GET",record,undefined,cookie)).data.value.quality,720);
    assert.equal((await call("GET",base+"/runs",undefined,cookie)).data.runs.length,1);
    const manual=await call("POST",workflow+"/run",{},cookie,{"idempotency-key":"restore-pilot-1"});
    assert.equal(manual.data.outcome,"ok");
    assert.equal((await call("GET",base+"/runs",undefined,cookie)).data.runs.length,2);
  } finally {
    await stop();await rm(dir,{recursive:true,force:true});
  }
});
