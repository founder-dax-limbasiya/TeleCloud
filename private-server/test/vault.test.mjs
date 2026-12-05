import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { request } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("encrypted backup restores saved data on a fresh host and rejects a wrong key or damaged archive",{timeout:28000},async()=>{
  const work=await mkdtemp(join(tmpdir(),"swayam-vault-"));
  const source=join(work,"old-device"),backup=join(work,"backup.swayam"),dest=join(work,"replacement");
  const key=randomBytes(32).toString("hex")+"\n";
  const wrong=randomBytes(32).toString("hex")+"\n";
  const h1=join(work,"old-home"),h2=join(work,"new-home");
  await mkdir(h1);await mkdir(h2);
  const auth={email:"safe-test@example.test",password:"only-test-fixture-pass"};
  function command(args,env,input){
    const r=spawnSync(process.execPath,args,{env:{...process.env,...env},input,encoding:"utf8",timeout:12000});
    if(r.error)throw r.error;
    return r;
  }
  const ok=r=>assert.equal(r.status,0,r.stderr);
  async function port(){
    const s=createServer();
    await new Promise((yes,no)=>s.once("error",no).listen(0,"127.0.0.1",yes));
    const n=s.address().port;await new Promise(yes=>s.close(yes));return n;
  }
  let child;
  async function start(dir,home,n){
    const p=spawn(process.execPath,["host.mjs","start",dir],{env:{...process.env,HOME:home,SWAYAM_PORT:String(n)},stdio:["ignore","pipe","pipe"]});
    child=p;
    await new Promise((yes,no)=>{
      let output="";
      const t=setTimeout(()=>no(new Error("Host did not start: "+output)),7000);
      const read=x=>{output+=x;if(output.includes("private server:")){clearTimeout(t);yes();}};
      p.stderr.on("data",read);p.stdout.on("data",read);
      p.on("error",e=>{clearTimeout(t);no(e);});
      p.on("exit",()=>{clearTimeout(t);no(new Error("Server quit: "+output));});
    });
  }
  async function stop(){
    const p=child;child=null;if(!p||p.exitCode!==null||p.signalCode!==null)return;
    const exit=once(p,"exit");
    p.kill("SIGTERM");
    const timeout=setTimeout(()=>p.kill("SIGKILL"),4000);
    try{await exit;}finally{clearTimeout(timeout);}
  }
  function call(n,ca,method,path,body,cookie,headers={}){
    return new Promise((yes,no)=>{
      const binary=Buffer.isBuffer(body);
      const data=body===undefined?null:binary?body:Buffer.from(JSON.stringify(body));
      const r=request({host:"127.0.0.1",servername:"localhost",port:n,ca,method,path,agent:false,
        headers:{host:"localhost:"+n,origin:"https://localhost:"+n,...(cookie?{cookie}:{}),
         ...(data?{"content-type":binary?"application/octet-stream":"application/json","content-length":data.length}:{}),...headers}},res=>{
        const blocks=[];res.on("data",x=>blocks.push(x));res.on("error",no);
        res.on("end",()=>yes({status:res.statusCode,headers:res.headers,bytes:Buffer.concat(blocks)}));
      });r.setTimeout(4500,()=>r.destroy(new Error("HTTPS timeout")));r.on("error",no);r.end(data);
    });
  }
  async function login(n,ca){
    const r=await call(n,ca,"POST","/api/login",auth);assert.equal(r.status,200);
    return r.headers["set-cookie"][0].split(";")[0];
  }
  const outsider={email:"other-vault-test@example.test",password:"distinct-synthetic-test-pass"};
  const flow="/api/companies/studio/workflows/stage";
  const steps=[{action:"copy",from:"draft",key:"workflow-result"}];
  const draft="/api/companies/studio/records/draft";
  const file="/api/companies/studio/files/thumb.bin";
  const payload={state:"draft",title:"portable rehearsal"};
  const bytes=Buffer.from([0,64,127,128,255]);
  const newItem={"if-none-match":"*"};
  try{
    ok(command(["host.mjs","setup",source,auth.email,"studio"],{HOME:h1},auth.password+"\n"));
    ok(command(["operator.mjs","add-user",outsider.email,"agency","write"],{HOME:h1,TC_DB:join(source,"swayam.sqlite")},outsider.password+"\n"));
    const first=await port(),oldCA=await readFile(join(source,"cert.pem"));
    await start(source,h1,first);
    const cookie=await login(first,oldCA);
    assert.equal((await call(first,oldCA,"PUT",draft,payload,cookie,newItem)).status,201);
    assert.equal((await call(first,oldCA,"PUT",file,bytes,cookie,newItem)).status,201);
    assert.equal((await call(first,oldCA,"PUT",flow,{steps,everyMinutes:15},cookie)).status,200);
    const model="/api/companies/studio/models/inbox";
    const examples=[
      {label:"Billing",text:"invoice receipt"},{label:"Billing",text:"paid invoice"},
      {label:"Support",text:"account login"},{label:"Support",text:"account password"}
    ];
    assert.equal((await call(first,oldCA,"PUT",model,{examples},cookie)).status,201);
    const initial=await call(first,oldCA,"POST",flow+"/run",{},cookie,{"idempotency-key":"original-vault-run"});
    assert.equal(JSON.parse(initial.bytes).outcome,"ok");
    ok(command(["vault.mjs","seal",source,backup],{HOME:h1},key));
    const archive=await readFile(backup);
    assert.equal(archive.subarray(0,8).toString(),"SWYMBOX1");
    assert.equal(archive.includes(Buffer.from("SQLite format 3")),false);
    assert.equal(archive.includes(Buffer.from(payload.title)),false);
    assert.equal(command(["vault.mjs","seal",source,backup],{HOME:h1},key).status,1);
    assert.deepEqual(await readFile(backup),archive);
    assert.equal(command(["vault.mjs","recover",dest,backup],{HOME:h2},wrong).status,1);
    const changed=Buffer.from(archive);changed[80]^=128;
    const bad=join(work,"corrupt.swayam");
    await writeFile(bad,changed);
    assert.equal(command(["vault.mjs","recover",dest,bad],{HOME:h2},key).status,1);
    await writeFile(bad,archive.subarray(0,-8));
    assert.equal(command(["vault.mjs","recover",dest,bad],{HOME:h2},key).status,1);
    assert.ok(!(await readdir(work)).some(x=>x.startsWith(".restore-")||x==="replacement"));

    await stop();
    await rm(source,{recursive:true}); // Only the synthetic old profile inside this test directory.
    ok(command(["vault.mjs","recover",dest,backup],{HOME:h2},key));
    const freshCA=await readFile(join(dest,"cert.pem"));
    assert.notDeepEqual(freshCA,oldCA);
    assert.equal(command(["vault.mjs","recover",dest,backup],{HOME:h2},key).status,1);
    const second=await port();
    await start(dest,h2,second);
    await assert.rejects(call(second,oldCA,"GET","/health"));
    assert.equal((await call(second,freshCA,"GET","/api/me",undefined,cookie)).status,401);
    const fresh=await login(second,freshCA);
    assert.deepEqual(JSON.parse((await call(second,freshCA,"GET",draft,undefined,fresh)).bytes).value,payload);
    assert.deepEqual((await call(second,freshCA,"GET",file,undefined,fresh)).bytes,bytes);
    const predicted=await call(second,freshCA,"POST",model+"/predict",{text:"paid receipt"},fresh);
    assert.equal(predicted.status,200);
    assert.equal(JSON.parse(predicted.bytes).label,"Billing");
    const definition=await call(second,freshCA,"GET","/api/companies/studio/workflows",undefined,fresh);
    assert.equal(definition.status,200);
    const replay=await call(second,freshCA,"POST",flow+"/run",{},fresh,{"idempotency-key":"original-vault-run"});
    assert.equal(JSON.parse(replay.bytes).id,JSON.parse(initial.bytes).id);
    const resumed=await call(second,freshCA,"POST",flow+"/run",{},fresh,{"idempotency-key":"restored-vault-run"});
    assert.equal(JSON.parse(resumed.bytes).outcome,"ok");
    const otherLogin=await call(second,freshCA,"POST","/api/login",outsider);
    assert.equal(otherLogin.status,200);
    const other=otherLogin.headers["set-cookie"][0].split(";")[0];
    for(const route of [draft,file,"/api/companies/studio/workflows"]){
      assert.equal((await call(second,freshCA,"GET",route,undefined,other)).status,404);
    }

  } finally {await stop();await rm(work,{recursive:true,force:true});}
});
