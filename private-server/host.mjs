import { spawn, execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { X509Certificate, createPrivateKey } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:https";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { validEmail, identityPattern } from "./store.mjs";

process.umask(0o077);
const cwd=fileURLToPath(new URL(".",import.meta.url));
function owned(dir,where) {
  const f=lstatSync(dir);
  if((where==="folder"?!f.isDirectory():!f.isFile())||(f.mode&0o077)!==0||
     (typeof process.getuid==="function"&&f.uid!==process.getuid()))
    throw new Error("Use an owner-only data folder and files, not shared Android storage or links");
}
function localPort(){
  const raw=process.env.SWAYAM_PORT??"8443";
  if(!/^\d{4,5}$/.test(raw)||Number(raw)<1024||Number(raw)>65535)
    throw new Error("SWAYAM_PORT must be between 1024 and 65535");
  return Number(raw);
}
function paths(root){
  return {root,db:join(root,"swayam.sqlite"),cert:join(root,"cert.pem"),key:join(root,"key.pem")};
}
function verify(p){
  owned(p.root,"folder");
  for(const f of [p.db,p.cert,p.key])owned(f,"file");
  const pem=readFileSync(p.cert);
  const cert=new X509Certificate(pem);
  if(!cert.checkHost("localhost")||!cert.checkIP("127.0.0.1")||
     !cert.checkPrivateKey(createPrivateKey(readFileSync(p.key)))||
     Date.parse(cert.validFrom)>Date.now()||Date.parse(cert.validTo)<=Date.now())
    throw new Error("Local TLS certificate is expired, invalid or mismatched");
  const db=new DatabaseSync(p.db,{readOnly:true,timeout:3000});
  try{
    const version=db.prepare("PRAGMA user_version").get().user_version;
    if(![1,2,3,4,5].includes(version)||!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='records'").get())
      throw new Error("This is not a supported Swayam database");
  } finally {db.close();}
  return pem;
}
function ctl(p,args,input){
  return execFileSync(process.execPath,["operator.mjs",...args],{cwd,env:{...process.env,TC_DB:p.db},input,encoding:"utf8",
    stdio:["pipe","pipe","pipe"],timeout:15000});
}
function checkHTTPS(port,ca){
  return new Promise((resolve,reject)=>{
    const r=request({host:"127.0.0.1",servername:"localhost",port,path:"/health",ca,agent:false,headers:{host:"localhost:"+port}},res=>{
      const data=[];
      res.on("data",b=>{data.push(b);if(data.length>16)r.destroy(new Error("Unexpected health response"));});
      res.on("error",reject);
      res.on("end",()=>{
        try {
          if(res.statusCode!==200||JSON.parse(Buffer.concat(data)).service!=="telecloud-private")throw new Error("Swayam did not answer its health check");
          resolve();
        }catch(e){reject(e);}
      });
    });
    r.setTimeout(4000,()=>r.destroy(new Error("Swayam is not responding")));
    r.on("error",reject);r.end();
  });
}
async function serve(p,port){
  const env={...process.env,TC_DB:p.db,TC_CERT:p.cert,TC_KEY:p.key,TC_BIND:"127.0.0.1",TC_PORT:String(port),
    TC_ORIGIN:"https://localhost:"+port,TC_ALLOW_LAN:"no"};
  let child;
  const stop=new AbortController();
  const halt=signal=>{stop.abort();child?.kill(signal);};
  const end=()=>halt("SIGTERM"),interrupt=()=>halt("SIGINT");
  process.on("SIGTERM",end);process.on("SIGINT",interrupt);
  const attempts=[];
  try {
    while(!stop.signal.aborted){
      verify(p);
      const proc=spawn(process.execPath,["server.mjs"],{cwd,env,stdio:"inherit"});
      child=proc;
      if(proc.pid)console.log("Swayam worker PID "+proc.pid);
      const result=await new Promise((resolve,reject)=>{
        proc.once("error",reject);
        proc.once("exit",(status,signal)=>resolve({status,signal}));
      });
      child=undefined;
      if(stop.signal.aborted||result.status===0||result.signal==="SIGTERM"||result.signal==="SIGINT")return;
      const time=Date.now();
      while(attempts.length&&attempts[0]<time-60000)attempts.shift();
      attempts.push(time);
      if(attempts.length>4)throw new Error("Swayam stopped after repeated faults; review the local logs");
      const backoff=1000*Math.pow(2,attempts.length-1);
      console.error("Swayam worker stopped unexpectedly; restarting in "+backoff+" ms");
      try{await delay(backoff,undefined,{signal:stop.signal});}
      catch(e){if(e.name!=="AbortError")throw e;}
    }
  } finally {process.off("SIGTERM",end);process.off("SIGINT",interrupt);}
}

function freshProfile(p,setup){
  if(existsSync(p.root))throw new Error("Choose a new data directory; existing data was not changed");
  mkdirSync(p.root,{mode:0o700});
  try {
    execFileSync("sh",["scripts/local-certificate.sh",p.root],{cwd,stdio:"pipe",timeout:15000});
    chmodSync(p.cert,0o600);
    const result=setup();
    verify(p);
    return result;
  } catch(e) {
    // Remove only the new profile created by this invocation.
    rmSync(p.root,{recursive:true,force:true});
    throw e;
  }
}
const usage="Usage: host.mjs setup DIR EMAIL COMPANY | recover NEW_DIR BACKUP | start DIR | probe DIR";
const [action,dir,...args]=process.argv.slice(2);
try{
  if(!dir)throw new Error(usage);
  const p=paths(resolve(dir));
  if(action==="setup"&&args.length===2){
    const [email,company]=args;
    if(!validEmail(email)||!identityPattern.test(company))throw new Error("Enter a lowercase email and a short company name");
    if(process.stdin.isTTY)throw new Error("Provide the new account password privately via stdin, not as a command argument");
    const password=readFileSync(0,"utf8").replace(/\r?\n$/,"");
    if(password.length<14||password.length>128)throw new Error("Password must be 14 to 128 characters");
    const result=freshProfile(p,()=>ctl(p,["add-user",email,company,"write"],password+"\n"));
    process.stdout.write(result);
  }else if(args.length===1&&action==="recover"){
    const backup=resolve(args[0]);
    owned(backup,"file");
    freshProfile(p,()=>ctl(p,["restore",backup,p.db]));
    console.log("Recovered Swayam to a new private profile. Existing accounts retained; previous sessions cleared.");
  }else if(args.length===0&&action==="start"){
    const port=localPort();verify(p);await serve(p,port);
  }else if(args.length===0&&action==="probe"){
    const port=localPort();const cert=verify(p);await checkHTTPS(port,cert);
    console.log("Swayam is responding over trusted local HTTPS");
  }else throw new Error(usage);
}catch(e){console.error(e.message);process.exitCode=1;}
