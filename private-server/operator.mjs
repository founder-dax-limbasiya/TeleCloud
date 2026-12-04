import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Store,checkedCopy,validEmail,identityPattern,recordPattern } from "./store.mjs";
import { dailySnapshot } from "./snapshots.mjs";
process.umask(0o077);
const [command,...args]=process.argv.slice(2);
const path=process.env.TC_DB??"data/telecloud.sqlite";
try {
  if(command==="backup"&&args.length===1){await checkedCopy(path,args[0]);console.log("Verified backup saved");}
  else if(command==="daily-backup"&&(args.length===1||args.length===2)){
    const result=await dailySnapshot(path,args[0],args[1]===undefined?7:Number(args[1]));
    console.log(result.created?"Verified daily backup saved: "+result.name:"Today's snapshot already exists");
  }else if(command==="restore"&&args.length===2){await checkedCopy(args[0],args[1],true);console.log("Verified restore saved; previous logins cleared");}
  else if(command==="add-user"&&args.length===3){
    const store=new Store(path);
    try{
      const [email,company,role]=args;
      const pwd=readFileSync(0,"utf8").replace(/\r?\n$/,"");
      const code=store.provision(email.trim().toLowerCase(),company,role,pwd);
      console.log("Account saved. Store this one-use recovery code securely: "+code);
    } finally {store.close();}
  }else if(command==="revoke-access"&&args.length===2){
    const store=new Store(path);
    try{console.log(store.revoke(args[0].trim().toLowerCase(),args[1])?"Access revoked":"No such membership");}
    finally{store.close();}
  }else if(command==="run-approved"&&args.length===0){
    const actor=process.env.TC_AUTOMATION_ACTOR??"";
    const company=process.env.TC_AUTOMATION_COMPANY??"";
    const flow=process.env.TC_AUTOMATION_FLOW??"";
    if(!validEmail(actor)||!identityPattern.test(company)||!recordPattern.test(flow))throw new Error("Configure a fixed local automation target before using the adapter");
    const store=new Store(path);
    try{
      if(store.role(actor,company)!=="write")throw new Error("Approved local workflow account lacks write access");
      const result=store.run(company,flow,actor,"manual",randomUUID(),Date.now());
      if(!result)throw new Error("Approved workflow is missing");
      console.log(JSON.stringify(result));
      if(result.outcome!=="ok")process.exitCode=1;
    }finally{store.close();}
  }else throw new Error("Usage: add-user EMAIL COMPANY read|write (password from stdin); revoke-access EMAIL COMPANY; backup FILE; daily-backup DIRECTORY [KEEP]; restore SNAPSHOT NEW_FILE; run-approved");

}catch(e){console.error(e.message);process.exitCode=1;}
