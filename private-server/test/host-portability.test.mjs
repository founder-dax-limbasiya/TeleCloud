import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { request } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("a different host can restore all records and files without the old profile or its TLS keys",{timeout:28000},async()=>{
  const work=await mkdtemp(join(tmpdir(),"swayam-portability-"));
  const source=join(work,"old-device"),backup=join(work,"backup.sqlite"),dest=join(work,"replacement");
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
  const draft="/api/companies/studio/records/draft";
  const file="/api/companies/studio/files/thumb.bin";
  const payload={state:"draft",title:"portable rehearsal"};
  const bytes=Buffer.from([0,64,127,128,255]);
  const newItem={"if-none-match":"*"};
  try{
    ok(command(["host.mjs","setup",source,auth.email,"studio"],{HOME:h1},auth.password+"\n"));
    const first=await port(),oldCA=await readFile(join(source,"cert.pem"));
    await start(source,h1,first);
    const cookie=await login(first,oldCA);
    assert.equal((await call(first,oldCA,"PUT",draft,payload,cookie,newItem)).status,201);
    assert.equal((await call(first,oldCA,"PUT",file,bytes,cookie,newItem)).status,201);
    ok(command(["operator.mjs","backup",backup],{HOME:h1,TC_DB:join(source,"swayam.sqlite")}));
    await stop();
    await rm(source,{recursive:true}); // Only the synthetic old profile inside this test directory.
    ok(command(["host.mjs","recover",dest,backup],{HOME:h2}));
    const freshCA=await readFile(join(dest,"cert.pem"));
    assert.notDeepEqual(freshCA,oldCA);
    assert.equal(command(["host.mjs","recover",dest,backup],{HOME:h2}).status,1);
    const second=await port();
    await start(dest,h2,second);
    await assert.rejects(call(second,oldCA,"GET","/health"));
    assert.equal((await call(second,freshCA,"GET","/api/me",undefined,cookie)).status,401);
    const fresh=await login(second,freshCA);
    assert.deepEqual(JSON.parse((await call(second,freshCA,"GET",draft,undefined,fresh)).bytes).value,payload);
    assert.deepEqual((await call(second,freshCA,"GET",file,undefined,fresh)).bytes,bytes);
  } finally {await stop();await rm(work,{recursive:true,force:true});}
});
