import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { chmod, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("fresh host setup, trusted HTTPS probe and restart without resetting local data",{timeout:25000},async()=>{
  const home=await mkdtemp(join(tmpdir(),"swayam-host-test-"));
  const data=join(home,"new-profile"),pass="synthetic-host-test-password";
  const net=createServer();await new Promise((ok,fail)=>net.once("error",fail).listen(0,"127.0.0.1",ok));
  const port=net.address().port;await new Promise(ok=>net.close(ok));
  const env={...process.env,SWAYAM_PORT:String(port),TC_BIND:"0.0.0.0",TC_ALLOW_LAN:"yes"};
  const run=(args,input)=>spawnSync(process.execPath,["host.mjs",...args],{env,input,encoding:"utf8",timeout:10000});
  let child;
  async function boot(){
    const p=spawn(process.execPath,["host.mjs","start",data],{env,stdio:["ignore","pipe","pipe"]});
    child=p;
    let log="";
    await new Promise((ok,fail)=>{
      const t=setTimeout(()=>fail(new Error("Host did not start: "+log)),6000);
      const inspect=b=>{log+=b;if(log.includes("private server:")){clearTimeout(t);ok();}};
      p.stdout.on("data",inspect);p.stderr.on("data",inspect);
      p.once("exit",()=>{clearTimeout(t);fail(new Error("Host exited: "+log));});
      p.once("error",e=>{clearTimeout(t);fail(e);});
    });
    assert.match(log,/\(127\.0\.0\.1\)/);
  }
  async function stop(){
    if(!child)return;
    const p=child;child=null;
    if(p.exitCode!==null||p.signalCode!==null)return;
    const done=once(p,"exit");p.kill("SIGTERM");
    const abort=setTimeout(()=>p.kill("SIGKILL"),4000);
    try{await done;}finally{clearTimeout(abort);}
  }
  try{
    assert.equal(run(["setup",data,"bad","studio"],pass).status,1);
    const first=run(["setup",data,"owner@example.test","studio"],pass);
    assert.equal(first.status,0,first.stderr);
    assert.ok(first.stdout.includes("one-use recovery code"));
    assert.equal((await stat(data)).mode & 0o077,0);
    const db=await readFile(join(data,"swayam.sqlite"));
    assert.equal(run(["setup",data,"owner@example.test","studio"],pass).status,1);
    assert.deepEqual(await readFile(join(data,"swayam.sqlite")),db);
    await boot();
    const probe=run(["probe",data]);
    assert.equal(probe.status,0,probe.stderr);
    await stop();
    assert.equal(run(["probe",data]).status,1);
    await chmod(join(data,"key.pem"),0o644);
    assert.equal(run(["start",data]).status,1);
    await chmod(join(data,"key.pem"),0o600);
    await boot();
    assert.equal(run(["probe",data]).status,0);
  }finally{await stop();await rm(home,{recursive:true,force:true});}
});
