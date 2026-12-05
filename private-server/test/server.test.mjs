import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { request } from "node:https";
import { createTeleCloud } from "../server.mjs";
import { Store,checkedCopy } from "../store.mjs";

async function fixture(testFn){
  const dir=await mkdtemp(join(tmpdir(),"telecloud-private-test-"));
  let db,server;
  try{
    execFileSync("sh",["scripts/local-certificate.sh",dir],{stdio:"ignore"});
    const cert=await readFile(join(dir,"cert.pem")),key=await readFile(join(dir,"key.pem"));
    const dbPath=join(dir,"main.sqlite");
    db=new Store(dbPath);
    const oldPassword="example-password-for-test";
    const code=db.provision("owner@example.test","frameflow","write",oldPassword);
    db.provision("viewer@example.test","frameflow","read",oldPassword);
    db.provision("other@example.test","orbit","write",oldPassword);
    // Reserve a localhost port, then use its origin in the browser-facing server config.
    const {createServer}=await import("node:net");
    const net=createServer();
    await new Promise((r,j)=>net.once("error",j).listen(0,"127.0.0.1",r));
    const port=net.address().port;await new Promise(r=>net.close(r));
    const origin="https://localhost:"+port;
    const calls=[];
    const githubFetch=async(url,opts)=>{
      calls.push([url,opts.method,opts.headers.authorization,opts.redirect]);
      return Response.json({full_name:"daksh/telecloud",default_branch:"main",private:true,extra:"ignored"});
    };
    server=createTeleCloud({store:db,tls:{cert,key},origin,githubFetch});
    await new Promise((r,j)=>server.once("error",j).listen(port,"127.0.0.1",r));
    function call(method,path,body,cookie,headers={}){
      return new Promise((resolve,reject)=>{
        const str=Buffer.isBuffer(body)?body:body!==undefined?JSON.stringify(body):undefined;
        const req=request({host:"127.0.0.1",servername:"localhost",port,path,method,ca:cert,
          headers:{host:"localhost:"+port,origin,...(cookie?{cookie}:{}),
            ...(str!==undefined?{"content-type":Buffer.isBuffer(body)?"application/octet-stream":"application/json","content-length":Buffer.byteLength(str)}:{}),...headers}},res=>{
          const buffers=[];res.on("data",v=>buffers.push(v));res.on("end",()=>{
            const raw=Buffer.concat(buffers);
            const type=res.headers["content-type"]??"";
            resolve({code:res.statusCode,headers:res.headers,data:type.includes("json")?JSON.parse(raw.toString("utf8")):type.includes("octet-stream")?raw:raw.toString("utf8")});
          });
        });
        req.on("error",reject);req.end(str);
      });
    }
    const signIn=(email,password=oldPassword)=>call("POST","/api/login",{email,password});
    function events(path,cookie,extra={}){
      const ready=new Promise((resolve,reject)=>{
        const req=request({host:"127.0.0.1",servername:"localhost",port,path,method:"GET",ca:cert,
          headers:{host:"localhost:"+port,cookie,...extra}},resolve);
        req.on("error",reject);req.end();
      });
      return ready.then(res=>{
        const queued=[];let pending=null,buffer="";
        res.on("data",raw=>{
          buffer+=raw.toString();
          while(buffer.includes("\n\n")){
            const sep=buffer.indexOf("\n\n");
            const frame=buffer.slice(0,sep);buffer=buffer.slice(sep+2);
            const event=frame.match(/^event: (.+)$/m)?.[1];
            const data=frame.match(/^data: (.+)$/m)?.[1];
            const id=frame.match(/^id: (\d+)$/m)?.[1];
            if(event&&data){
              const value={event,data:JSON.parse(data),id};
              if(pending){const fn=pending;pending=null;fn(value);}else queued.push(value);
            }
          }
        });
        return {next(){
          if(queued.length)return Promise.resolve(queued.shift());
          return new Promise((resolve,reject)=>{
            const timeout=setTimeout(()=>{pending=null;reject(new Error("No SSE event"));},3500);
            pending=value=>{clearTimeout(timeout);resolve(value);};
          });
        },close(){res.destroy();}};
      });
    }
    await testFn({call,signIn,code,db,dir,dbPath,calls,events});
  }finally{
    if(server?.listening)await new Promise(r=>server.close(r));
    db?.close();
    await rm(dir,{recursive:true,force:true});
  }
}

const cookie=x=>x.headers["set-cookie"][0].split(";")[0];
const record="/api/companies/frameflow/records/presets";

test("private HTTPS workspace: sign-in, roles, isolation, records, and recovery",()=>fixture(async({call,signIn,code,db})=>{
  assert.match((await call("GET","/")).data,/Forgot password/);
  assert.equal((await call("GET",record)).code,401);
  const bad=await call("POST","/api/login",{email:"owner@example.test",password:"example-password-for-test"},undefined,
    {"origin":"https://elsewhere.test","sec-fetch-site":"same-origin"});
  assert.equal(bad.code,403);
  const ok=await signIn("owner@example.test");
  assert.equal(ok.code,200);
  assert.match(ok.headers["set-cookie"][0],/Secure; HttpOnly; SameSite=Strict/);
  const session=cookie(ok);
  const readOnly=cookie(await signIn("viewer@example.test"));
  const other=cookie(await signIn("other@example.test"));
  assert.equal((await call("GET",record,undefined,other)).code,404);
  assert.equal((await call("PUT",record,{quality:720},readOnly,{"if-none-match":"*"})).code,403);
  assert.equal((await call("PUT",record,{quality:720},session,{origin:"https://elsewhere.test","if-none-match":"*"})).code,403);
  assert.equal((await call("PUT",record,{quality:720},session)).code,428);
  const created=await call("PUT",record,{quality:720,sample:"ગુજરાતી"},session,{"if-none-match":"*"});
  assert.equal(created.code,201);
  const revision=created.headers.etag;
  assert.equal((await call("GET",record,undefined,readOnly)).data.value.sample,"ગુજરાતી");
  assert.equal((await call("PUT",record,{quality:1080},session,{"if-match":'"999"'})).code,412);
  assert.equal((await call("GET","/api/companies/frameflow/activity",undefined,session)).data.activity[0].actor,"owner@example.test");

  const newPassword="a-new-password-for-testing";
  const recovered=await call("POST","/api/recover",{email:"owner@example.test",password:newPassword,code});
  assert.equal(recovered.code,200);
  assert.notEqual(recovered.data.recoveryCode,code);
  assert.equal((await call("GET",record,undefined,session)).code,401);
  assert.equal((await call("POST","/api/recover",{email:"owner@example.test",password:newPassword,code})).code,401);
  assert.equal((await signIn("owner@example.test")).code,401);
  const renewed=cookie(await signIn("owner@example.test",newPassword));
  assert.equal((await call("DELETE",record,undefined,renewed,{"if-match":revision})).code,200);
  assert.equal((await call("GET",record,undefined,renewed)).code,404);
  assert.notEqual(db.lookup("owner@example.test").hash,newPassword);
}));

test("backup and restore keep data, clear sessions, and never replace a file",()=>fixture(async({call,signIn,dbPath,dir})=>{
  const session=cookie(await signIn("owner@example.test"));
  await call("PUT",record,{status:"saved"},session,{"if-none-match":"*"});
  const snap=join(dir,"snap.sqlite"),target=join(dir,"restore.sqlite");
  await checkedCopy(dbPath,snap);
  await checkedCopy(snap,target,true);
  await assert.rejects(checkedCopy(snap,target,true),/already exists/);
  const restored=new Store(target);
  try{
    assert.equal(JSON.parse(restored.get("frameflow","presets").body).status,"saved");
    const secret=session.split("=")[1];
    assert.equal(restored.who(secret,Date.now()),undefined);
  }finally{restored.close();}
}));

test("optional GitHub sends read-only GET to a fixed host without keeping the token",()=>fixture(async({call,signIn,calls,dbPath})=>{
  assert.equal((await call("POST","/api/github/repository",{repository:"daksh/telecloud"})).code,401);
  const session=cookie(await signIn("owner@example.test"));
  const token="github_pat_"+"x".repeat(30);
  assert.equal((await call("POST","/api/github/repository",{repository:"../telecloud",token},session)).code,400);
  const reply=await call("POST","/api/github/repository",{repository:"daksh/telecloud",token},session);
  assert.deepEqual(reply.data,{name:"daksh/telecloud",branch:"main",private:true,archived:false});
  assert.deepEqual(calls,[["https://api.github.com/repos/daksh/telecloud","GET","Bearer "+token,"error"]]);
  assert.equal((await readFile(dbPath)).includes(Buffer.from(token)),false);
  assert.equal(JSON.stringify(reply.data).includes(token),false);
}));

test("automation runs manually and on a schedule, rolls back failed steps, and is company scoped",()=>fixture(async({call,signIn,db})=>{
  const owner=cookie(await signIn("owner@example.test")),viewer=cookie(await signIn("viewer@example.test"));
  const other=cookie(await signIn("other@example.test"));
  const route="/api/companies/frameflow/workflows";
  const flow=route+"/export";
  const define={steps:[{action:"set",key:"preset",value:{quality:720}},{action:"copy",from:"preset",key:"preset-copy"}],everyMinutes:15};
  assert.equal((await call("PUT",flow,define,viewer)).code,403);
  assert.equal((await call("PUT",flow,define,other)).code,404);
  assert.equal((await call("PUT",flow,{steps:[{action:"shell",key:"preset"}]},owner)).code,400);
  assert.equal((await call("PUT",flow,define,owner)).code,200);
  const manual=await call("POST",flow+"/run",{},owner,{"idempotency-key":"fixture-run-1"});
  assert.equal(manual.data.outcome,"ok");
  const replay=await call("POST",flow+"/run",{},owner,{"idempotency-key":"fixture-run-1"});
  assert.equal(replay.data.id,manual.data.id);
  assert.equal(JSON.parse(db.get("frameflow","preset-copy").body).quality,720);
  const next=db.workflows("frameflow")[0].nextRun;
  assert.equal(db.tick(next-1).length,0);
  assert.equal(db.tick(next).length,1);
  assert.equal(db.tick(next).length,0);
  assert.equal((await call("GET","/api/companies/frameflow/runs",undefined,viewer)).data.runs.length,2);

  const broken=route+"/bad";
  const bad={steps:[{action:"set",key:"must-rollback",value:{ok:true}},{action:"copy",from:"missing",key:"no-copy"}]};
  assert.equal((await call("PUT",broken,bad,owner)).code,200);
  const failed=await call("POST",broken+"/run",{},owner,{"idempotency-key":"fixture-run-2"});
  assert.equal(failed.data.outcome,"failed");
  assert.equal(db.get("frameflow","must-rollback"),undefined);
}));

test("Node-RED adapter runs one configured workflow and obeys revocation",()=>fixture(async({db,dbPath})=>{
  const actor="owner@example.test",company="frameflow",flow="daily";
  db.setWorkflow(company,flow,actor,{steps:[{action:"set",key:"ready",value:{ok:true}}],everyMinutes:15},1);
  const env={...process.env,TC_DB:dbPath,TC_AUTOMATION_COMPANY:company,TC_AUTOMATION_ACTOR:actor,TC_AUTOMATION_FLOW:flow};
  const result=execFileSync(process.execPath,["operator.mjs","run-approved"],{env,encoding:"utf8"});
  assert.equal(JSON.parse(result).outcome,"ok");
  assert.equal(JSON.parse(db.get(company,"ready").body).ok,true);
  assert.equal(db.revoke(actor,company),true);
  assert.equal(db.workflows(company)[0].nextRun,null);
  assert.throws(()=>execFileSync(process.execPath,["operator.mjs","run-approved"],{env,stdio:"pipe"}),/write access/);
}));

test("private storage uploads, live events, read-only access, revocation, and binary backup",()=>fixture(async({call,signIn,db,dbPath,dir,events})=>{
  const owner=cookie(await signIn("owner@example.test"));
  const reader=cookie(await signIn("viewer@example.test"));
  const outsider=cookie(await signIn("other@example.test"));
  const base="/api/companies/frameflow",path=base+"/files/logo.svg";
  const blob=Buffer.from([0,255,10,60,62,0]);
  assert.equal((await call("GET",base+"/events",undefined,outsider)).code,404);
  assert.equal((await call("PUT",path,blob,reader,{"if-none-match":"*"})).code,403);
  assert.equal((await call("PUT",path,blob,owner)).code,428);
  const stream=await events(base+"/events",reader);
  try{
    assert.equal((await stream.next()).event,"ready");
    const saved=await call("PUT",path,blob,owner,{"if-none-match":"*"});
    assert.equal(saved.code,201);
    const event=await stream.next();
    assert.equal(event.event,"change");
    assert.equal(event.data.event,"file-save");
    assert.equal(event.data.key,"logo.svg");
    const reopened=await events(base+"/events",reader,{"last-event-id":"0"});
    try {
      assert.equal((await reopened.next()).event,"ready");
      assert.equal((await reopened.next()).id,event.id);
    }finally{reopened.close();}
    const dl=await call("GET",path,undefined,reader);
    assert.deepEqual(dl.data,blob);
    assert.equal(dl.headers["content-disposition"],'attachment; filename="logo.svg"');
    assert.equal((await call("GET",path,undefined,outsider)).code,404);
    assert.equal((await call("PUT",path,blob,owner,{"if-none-match":"*"})).code,412);
    assert.equal((await call("DELETE",path,undefined,owner,{"if-match":'"999"'})).code,412);
    assert.equal((await call("GET",base+"/files",undefined,reader)).data.used,blob.length);

    const backup=join(dir,"files-backup.sqlite"),restored=join(dir,"files-restore.sqlite");
    await checkedCopy(dbPath,backup);await checkedCopy(backup,restored,true);
    const copy=new Store(restored);
    try{assert.deepEqual(Buffer.from(copy.file("frameflow","logo.svg").bytes),blob);}
    finally{copy.close();}
    assert.equal((await call("DELETE",path,undefined,owner,{"if-match":saved.headers.etag})).code,200);
    assert.equal((await stream.next()).data.event,"file-delete");
    db.revoke("viewer@example.test","frameflow");
    assert.equal((await stream.next()).event,"access-ended");
  }finally{stream.close();}
}));

test("workspace resumes across devices without sharing sessions or exposing other users' location",()=>fixture(async({call,signIn,db})=>{
  const endpoint="/api/me/resume", account="owner@example.test";
  const a=cookie(await signIn(account));
  const b=cookie(await signIn(account));
  const viewer=cookie(await signIn("viewer@example.test"));
  assert.notEqual(a,b);
  assert.equal((await call("GET","/api/me")).code,401);
  const location={company:"frameflow",kind:"record",key:"presets"};
  assert.equal((await call("PUT",endpoint,{account,...location},a)).code,404);
  const created=await call("PUT",record,{theme:"green"},a,{"if-none-match":"*"});
  assert.equal(created.code,201);
  assert.equal((await call("PUT",endpoint,{account,...location},a)).code,200);
  assert.deepEqual((await call("GET","/api/me",undefined,b)).data.resume,location);
  assert.equal((await call("GET",record,undefined,b)).data.value.theme,"green");
  assert.equal((await call("GET","/api/me",undefined,viewer)).data.resume,null);
  assert.equal((await call("PUT",endpoint,{account,...location},viewer)).code,409);
  assert.equal((await call("PUT",endpoint,{account,company:"orbit",kind:"company",key:null},b)).code,404);
  assert.equal((await call("PUT",endpoint,{account,...location},b,{origin:"https://untrusted.example"})).code,403);
  assert.equal((await call("POST","/api/logout",{},a)).code,200);
  assert.deepEqual((await call("GET","/api/me",undefined,b)).data.resume,location);
  assert.equal((await call("DELETE",record,undefined,b,{"if-match":created.headers.etag})).code,200);
  assert.deepEqual((await call("GET","/api/me",undefined,b)).data.resume,{company:"frameflow",kind:"company",key:null});
  db.revoke(account,"frameflow");
  const next=cookie(await signIn(account));
  assert.equal((await call("GET","/api/me",undefined,next)).data.resume,null);
}));
 
test("menu section resumes independently of record or workflow selection",()=>fixture(async({call,signIn})=>{
  const account="owner@example.test", endpoint="/api/me/resume";
  const a=cookie(await signIn(account)),b=cookie(await signIn(account));
  const pick={company:"frameflow",kind:"company",key:null,section:"files"};
  assert.equal((await call("PUT",endpoint,{account,...pick},a)).code,200);
  assert.deepEqual((await call("GET","/api/me",undefined,b)).data.resume,pick);
  assert.equal((await call("PUT",endpoint,{account,...pick,section:"made-up"},b)).code,400);
  assert.equal((await call("PUT",endpoint,{account,...pick,kind:"record",key:"test"},b)).code,400);
  assert.deepEqual((await call("GET","/api/me",undefined,a)).data.resume,pick);
}));

test("workspace and favicon expose the Swayam product name",()=>fixture(async({call})=>{
  const home=await call("GET","/");
  assert.equal(home.code,200);
  assert.match(home.data,/<title>Swayam<\/title>/);
  assert.match(home.data,/<strong>Swayam<\/strong>/);
  assert.ok(!home.data.includes("TeleCloud"));
  const icon=await call("GET","/swayam-mark.svg");
  assert.equal(icon.code,200);
  assert.match(icon.headers["content-type"],/^image\/svg\+xml/);
}));

test("private text training, prediction and export are bounded and company scoped",()=>fixture(async({call,signIn,db})=>{
  const owner=cookie(await signIn("owner@example.test")),viewer=cookie(await signIn("viewer@example.test"));
  const outsider=cookie(await signIn("other@example.test"));
  const models="/api/companies/frameflow/models", target=models+"/sort-demo";
  const examples=[
    {label:"Support",text:"password reset required"},
    {label:"Support",text:"account login password help"},
    {label:"Billing",text:"invoice charge receipt"},
    {label:"Billing",text:"receipt for payment invoice"}
  ];
  assert.equal((await call("GET","/api/server/status")).code,401);
  assert.equal((await call("GET","/api/server/status",undefined,owner)).data.telegramRequired,false);
  assert.equal((await call("GET",models,undefined,outsider)).code,404);
  assert.equal((await call("PUT",target,{examples},viewer)).code,403);
  assert.equal((await call("PUT",target,{examples:[...examples,examples[0]]},owner)).code,400);
  assert.equal((await call("PUT",target,{examples},owner)).code,201);
  assert.equal((await call("PUT",target,{examples},owner)).code,412);
  assert.deepEqual((await call("GET",models,undefined,viewer)).data.models,["sort-demo"]);
  assert.equal((await call("GET",target,undefined,outsider)).code,404);
  assert.equal((await call("GET",target,undefined,owner)).data.kind,"swayam-text-nb-1");
  assert.equal(db.get("frameflow","ai-model-sort-demo").body.includes("invoice charge receipt"),false);
  assert.equal((await call("POST",target+"/predict",{text:"invoice payment"},viewer)).data.label,"Billing");
  assert.equal((await call("POST",target+"/predict",{text:"password login"},owner)).data.label,"Support");
  assert.equal((await call("POST",target+"/predict",{text:"unfamiliar zzzz"},owner)).data.label,null);
  assert.equal((await call("POST",target+"/predict",{text:"z".repeat(301)},owner)).code,400);
  assert.equal((await call("POST",target+"/predict",{text:"password login"},outsider)).code,404);
  assert.equal((await call("PUT","/api/me/resume",{account:"owner@example.test",company:"frameflow",kind:"company",key:null,section:"ai-training"},owner)).code,200);
  assert.equal((await call("GET","/api/me",undefined,owner)).data.resume.section,"ai-training");
}));
