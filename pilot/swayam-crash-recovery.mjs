import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { request } from "node:https";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const cwd=resolve(process.argv[2]??"private-server");
const password="synthetic-company-fixture-password-only";
const tenants=["studio","agency","creator"];
const rows=Array.from({length:8},(_,i)=>"draft-"+i);
const files=new Map(tenants.map(company=>[company,randomBytes(512*1024)]));
const home=await mkdtemp(join(tmpdir(),"swayam-crash-pilot-"));
const certPath=join(home,"cert.pem"),keyPath=join(home,"key.pem");
const live=join(home,"live.sqlite"),snapshot=join(home,"snapshot.sqlite"),restored=join(home,"restored.sqlite");
const sockets=createServer();await new Promise((ok,fail)=>sockets.once("error",fail).listen(0,"127.0.0.1",ok));
const port=sockets.address().port;
await new Promise(ok=>sockets.close(ok));
const origin="https://localhost:"+port;
const baseEnv={...process.env,TC_KEY:keyPath,TC_CERT:certPath,TC_PORT:String(port),TC_BIND:"127.0.0.1",TC_ORIGIN:origin,TC_DB:live};
const route=(company,tail)=>"/api/companies/"+company+"/"+tail;

function run(exe,args,input){
  const result=spawnSync(exe,args,{cwd,env:baseEnv,input,encoding:"utf8",timeout:12000});
  if(result.error)throw result.error;
  if(result.status!==0)throw new Error(result.stderr||"Fixture command failed");
  return result.stdout;
}

let ca,active;
function call(method,path,{body,cookie,extra}={}){
  return new Promise((ok,fail)=>{
    const encoded=body===undefined?undefined:Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body));
    const r=request({host:"127.0.0.1",servername:"localhost",port,method,path,ca,agent:false,
      headers:{host:"localhost:"+port,origin,...(cookie?{cookie}:{}),
         ...(encoded?{"content-type":Buffer.isBuffer(body)?"application/octet-stream":"application/json","content-length":encoded.length}:{}),...extra}},res=>{
      const chunks=[];res.on("data",c=>chunks.push(c));res.on("error",fail);
      res.on("end",()=>{
        const bytes=Buffer.concat(chunks);
        ok({status:res.statusCode,headers:res.headers,bytes,
          json:()=>JSON.parse(bytes.toString("utf8"))});
      });
    });
    r.setTimeout(8000,()=>r.destroy(new Error("HTTPS request timed out")));
    r.on("error",fail);r.end(encoded);
  });
}

async function boot(db){
  const p=spawn(process.execPath,["server.mjs"],{cwd,env:{...baseEnv,TC_DB:db},stdio:["ignore","pipe","pipe"]});
  active=p;
  let error="";
  p.stderr.on("data",chunk=>{error+=chunk;});
  await new Promise((ok,fail)=>{
    const timeout=setTimeout(()=>fail(new Error("Server did not start: "+error)),8000);
    p.once("error",e=>{clearTimeout(timeout);fail(e);});
    p.once("exit",(c,s)=>{clearTimeout(timeout);fail(new Error("Server exited: "+c+"/"+s+" "+error));});
    p.stdout.on("data",chunk=>{
      if(chunk.toString().includes("private server:")){clearTimeout(timeout);ok();}
    });
  });
  assert.equal((await call("GET","/health")).status,200);
}
async function stop(signal="SIGTERM"){
  const p=active;active=undefined;
  if(!p||p.exitCode!==null||p.signalCode!==null)return;
  const exited=once(p,"exit");
  p.kill(signal);
  const alarm=setTimeout(()=>p.kill("SIGKILL"),4000);alarm.unref();
  try{await exited;}finally{clearTimeout(alarm);}
}
async function login(company){
  const r=await call("POST","/api/login",{body:{email:company+"@example.test",password}});
  assert.equal(r.status,200);
  return r.headers["set-cookie"][0].split(";")[0];
}

async function verify(cookies,postBackup){
  for(const company of tenants){
    const cookie=cookies.get(company);
    const data=await call("GET",route(company,"records"),{cookie});
    assert.equal(data.status,200);
    assert.equal(data.json().records.length,rows.length+(postBackup?1:0));
    for(const key of rows){
      const item=await call("GET",route(company,"records/"+key),{cookie});
      assert.equal(item.status,200);
      assert.deepEqual(item.json().value,{company,key,stage:"draft"});
    }
    const file=await call("GET",route(company,"files/thumbnail.bin"),{cookie});
    assert.equal(file.status,200);
    assert.deepEqual(file.bytes,files.get(company));
    const other=tenants.find(x=>x!==company);
    assert.equal((await call("GET",route(other,"records/"+rows[0]),{cookie})).status,404);
    assert.equal((await call("GET",route(other,"files/thumbnail.bin"),{cookie})).status,404);
    assert.equal((await call("GET",route(company,"records/after-snapshot"),{cookie})).status,postBackup?200:404);
  }
}

try {
  run("sh",["scripts/local-certificate.sh",home]);
  ca=await readFile(certPath);
  for(const company of tenants)run(process.execPath,["operator.mjs","add-user",company+"@example.test",company,"write"],password+"\n");
  await boot(live);
  const cookies=new Map();
  for(const company of tenants)cookies.set(company,await login(company));
  await Promise.all(tenants.flatMap(company=>rows.map(async key=>{
    const r=await call("PUT",route(company,"records/"+key),{cookie:cookies.get(company),body:{company,key,stage:"draft"},extra:{"if-none-match":"*"}});
    assert.equal(r.status,201);
  })));
  for(const company of tenants){
    const r=await call("PUT",route(company,"files/thumbnail.bin"),{cookie:cookies.get(company),body:files.get(company),extra:{"if-none-match":"*"}});
    assert.equal(r.status,201);
  }
  run(process.execPath,["operator.mjs","backup",snapshot]);
  for(const company of tenants){
    const r=await call("PUT",route(company,"records/after-snapshot"),{cookie:cookies.get(company),body:{company,committed:true},extra:{"if-none-match":"*"}});
    assert.equal(r.status,201);
  }
  await stop("SIGKILL");
  await boot(live);
  await verify(cookies,true);
  console.log("Abrupt process kill: 27 acknowledged records and 3 binary files preserved; companies isolated.");
  await stop();
  run(process.execPath,["operator.mjs","restore",snapshot,restored]);
  await boot(restored);
  for(const cookie of cookies.values())assert.equal((await call("GET","/api/me",{cookie})).status,401);
  const fresh=new Map();
  for(const company of tenants)fresh.set(company,await login(company));
  await verify(fresh,false);
  console.log("Point-in-time restore: 24 records and 3 binary files verified; later writes absent and old sessions revoked.");
}finally{
  await stop();
  await rm(home,{recursive:true,force:true});
}
