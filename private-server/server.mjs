import { createServer } from "node:https";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Store, checkPassword, validEmail, recoveryPattern, identityPattern, recordPattern, SESSION_MS, MAX_FILE_BYTES } from "./store.mjs";
import { workspaceSections } from "./store.mjs";

import {train, classify, validModel, modelName} from "./text-model.mjs";
import {validateWorkflow} from "./automation.mjs";
const runPattern=/^[a-zA-Z0-9-]{8,64}$/;
const repoPart=/^[A-Za-z0-9_.-]{1,100}$/;
const ghKey=/^(?:github_pat_|ghp_)[A-Za-z0-9_]{12,250}$/;
const COOKIE="__Host-telecloud";
const MAX_BODY=16384;
const sessionPattern=/^[a-zA-Z0-9_-]{43}$/;
const versionPattern=/^"[1-9][0-9]{0,14}"$/;
const files={
  "/":      ["./static/index.html","text/html"],
  "/swayam-mark.svg":["./static/swayam-mark.svg","image/svg+xml"],
  "/app.css":["./static/app.css","text/css"],
  "/app.js": ["./static/app.js","text/javascript"]
};

function splitStream(req,max) {
  return new Promise((resolve,reject)=>{
    let bytes=0;
    let chunks=[];
    req.on("data",chunk=>{
      bytes+=chunk.length;
      if(bytes>max)chunks=[];
      else chunks.push(chunk);
    });
    req.on("error",reject);
    req.on("end",()=>resolve(bytes>max?null:Buffer.concat(chunks)));
  });
}

function bodyJSON(req){
  return new Promise((resolve,reject)=>{
    let total=0, chunks=[], exceeded=false;
    req.on("data",chunk=>{
      total+=chunk.length;
      if(total>MAX_BODY){exceeded=true;chunks=[];}
      else chunks.push(chunk);
    });
    req.on("error",reject);
    req.on("end",()=>{
      if(exceeded) return resolve({status:413});
      try {
        const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks)));
        resolve(data && typeof data==="object" && !Array.isArray(data) ? {data} : {status:400});
      }catch{resolve({status:400});}
    });
  });
}

export function createTeleCloud({store,tls,origin,now=Date.now,githubFetch=fetch}) {
  const expected=new URL(origin);
  if(expected.protocol!=="https:" || expected.origin!==origin) throw new Error("TC_ORIGIN must be an HTTPS origin without a trailing slash");
  let activeChecks=0;
  const attempts=new Map();
  const subscribers=new Map();
  let heldUploads=0;
  function permitted(key){
    const t=now();
    if(attempts.size>=1024) for(const [ip,detail] of attempts) if(detail.until<=t)attempts.delete(ip);
    if(attempts.size>=1024 && !attempts.has(key))return false;
    const a=attempts.get(key);
    if(!a || a.until<=t){attempts.set(key,{count:1,until:t+60_000});return true;}
    return ++a.count<=8;
  }
  function sendEvent(state,name,data,id){
    if(state.res.destroyed)return false;
    const frame=(id===undefined?"":"id: "+id+"\n")+"event: "+name+"\ndata: "+JSON.stringify(data)+"\n\n";
    if(!state.res.write(frame)){state.res.end();return false;}
    return true;
  }

  function flushEvents(){
    for(const state of subscribers.values()){
      try {
        if(!store.who(state.session,now())||!store.role(state.actor,state.company)){
          sendEvent(state,"access-ended",{});state.res.end();continue;
        }
        const rows=store.activityAfter(state.company,state.tail);
        if(rows.length>100){
          state.tail=store.latestActivity(state.company);
          sendEvent(state,"refresh",{revision:state.tail},state.tail);
        } else for(const row of rows){
          state.tail=row.revision;
          if(!sendEvent(state,"change",row,state.tail))break;
        }
        if(now()-state.heartbeat>15_000){
          state.heartbeat=now();
          if(!state.res.write(": heartbeat\n\n"))state.res.end();
        }
      }catch{state.res.end();}
    }
  }

  const server=createServer({...tls,minVersion:"TLSv1.2",requestTimeout:8000,headersTimeout:5000},async(req,res)=>{
    const send=(code,body,headers={})=>{
      res.writeHead(code,{"cache-control":"no-store","x-content-type-options":"nosniff","referrer-policy":"same-origin",...headers,
        "content-security-policy":"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'"});
      if(Buffer.isBuffer(body))res.end(body);else res.end(JSON.stringify(body));
    };
    const json=(code,body,extra={})=>send(code,body,{"content-type":"application/json; charset=utf-8",...extra});
    try {
      if(req.headers.host!==expected.host)return json(421,{error:"wrong_host"});
      const url=new URL(req.url,origin);
      if(url.origin!==origin)return json(400,{error:"invalid_path"});
      const path=url.pathname;
      if(req.method==="GET" && Object.hasOwn(files,path)){
        const [file,type]=files[path];
        return send(200,readFileSync(new URL(file,import.meta.url)),{"content-type":type+"; charset=utf-8"});
      }
      if(req.method==="GET" && path==="/health")return json(200,{service:"telecloud-private",version:1});
      if(!["GET","POST","PUT","DELETE"].includes(req.method))return json(405,{error:"method_not_allowed"});
      const write=req.method!=="GET";
      if(write){
        let sameOrigin=false;
        if(req.headers.origin) sameOrigin=req.headers.origin===origin;
        else if(req.headers["sec-fetch-site"]==="same-origin" && req.headers.referer){
          try {sameOrigin=new URL(req.headers.referer).origin===origin;}catch{}
        }
        if(!sameOrigin)return json(403,{error:"bad_origin"});
      }
      const media=req.headers["content-type"]?.split(";")[0].trim();
      const filePut=req.method==="PUT" && /^\/api\/companies\/[^/]+\/files\/[^/]+$/.test(path);
      if(filePut && media!=="application/octet-stream")return json(415,{error:"binary_required"});
      if(["POST","PUT"].includes(req.method)&&!filePut&&media!=="application/json")return json(415,{error:"json_required"});
      if(Number(req.headers["content-length"]||0)>(filePut?MAX_FILE_BYTES:MAX_BODY))return json(413,{error:"body_limit"});
      const cookies=(req.headers.cookie??"").split(";").map(v=>v.trim());
      const sid=cookies.find(v=>v.startsWith(COOKIE+"="))?.slice(COOKIE.length+1);
      const session=sid && sessionPattern.test(sid)?sid:null;
      const setCookie=(value,maxAge)=>COOKIE+"="+value+"; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age="+maxAge;
      if(req.method==="POST" && ["/api/login","/api/recover"].includes(path)){
        if(!permitted(req.socket.remoteAddress||"local")||activeChecks>=4)return json(429,{error:"try_later"},{"retry-after":"60"});
        const raw=await bodyJSON(req);
        if(!raw.data)return json(raw.status,{error:"invalid_body"});
        const {email,password,code}=raw.data;
        const normalized=typeof email==="string"?email.trim().toLowerCase():"";
        if(!validEmail(normalized)||typeof password!=="string"||password.length>128)return json(400,{error:"invalid_credentials"});
        if(path==="/api/recover"){
          if(!recoveryPattern.test(typeof code==="string"?code:"")||password.length<14)return json(400,{error:"invalid_recovery"});
          const next=store.recover(normalized,code,password);
          if(!next)return json(401,{error:"invalid_recovery"});
          return json(200,{recoveryCode:next},{"set-cookie":setCookie("",0)});
        }
        if(activeChecks>=4)return json(429,{error:"try_later"},{"retry-after":"60"});
        activeChecks++;
        let ok;
        const row=store.lookup(normalized);
        try {ok=await checkPassword(password,row);}finally{activeChecks--;}
        if(!ok)return json(401,{error:"invalid_credentials"});
        const value=store.session(normalized,now(),row.hash);
        if(!value)return json(401,{error:"invalid_credentials"});
        return json(200,{email:normalized},{"set-cookie":setCookie(value,SESSION_MS/1000)});
      }
      if(req.method==="POST"&&path==="/api/logout"){
        store.logout(session);
        return json(200,{ok:true},{"set-cookie":setCookie("",0)});
      }
      const actor=store.who(session,now());
      if(!actor)return json(401,{error:"sign_in_required"});
      if(req.method==="GET"&&path==="/api/server/status"){
        return json(200,{reachable:true,uptimeSeconds:Math.floor(process.uptime()),datastore:"SQLite",
          telegramRequired:false,publicUptimeVerified:false});
      }
      const modelRoute=/^\/api\/companies\/([^/]+)\/models(?:\/([^/]+)(?:\/(predict))?)?$/.exec(path);
      if(modelRoute){
        const [,company,name,action]=modelRoute;
        const role=identityPattern.test(company)&&store.role(actor,company);
        if(!role||(name&&!modelName.test(name)))return json(404,{error:"not_found"});
        const prefix="ai-model-";
        const decode=row=>{if(!row)return null;try{const m=JSON.parse(row.body);return validModel(m)?m:null;}catch{return null;}};
        const key=name&&prefix+name;
        if(req.method==="GET"&&!name){
          const models=store.list(company).filter(x=>x.key.startsWith(prefix)&&modelName.test(x.key.slice(prefix.length))&&decode(store.get(company,x.key)))
            .map(x=>x.key.slice(prefix.length));
          return json(200,{models});
        }
        if(req.method==="GET"&&name&&!action){
          const model=decode(store.get(company,key));
          if(!model)return json(404,{error:"not_found"});
          return json(200,model,{"content-disposition":'attachment; filename="'+name+'.json"'});
        }
        if(req.method==="PUT"&&name&&!action){
          if(role!=="write")return json(403,{error:"read_only"});
          const raw=await bodyJSON(req);
          if(!raw.data)return json(raw.status,{error:"invalid_body"});
          if(store.who(session,now())!==actor||store.role(actor,company)!=="write")return json(403,{error:"read_only"});
          const model=train(raw.data.examples);
          if(!model)return json(400,{error:"invalid_training_examples"});
          const body=JSON.stringify(model);
          if(Buffer.byteLength(body)>MAX_BODY)return json(413,{error:"body_limit"});
          const result=store.change(company,key,actor,"new",body);
          if(result.error)return json(result.error,{error:result.error===412?"model_exists":"company_record_limit"});
          flushEvents();
          return json(201,{name,labels:model.labels,examples:model.docs.reduce((a,b)=>a+b,0)});
        }
        if(req.method==="POST"&&name&&action==="predict"){
          const raw=await bodyJSON(req);
          if(!raw.data)return json(raw.status,{error:"invalid_body"});
          if(store.who(session,now())!==actor||!store.role(actor,company))return json(404,{error:"not_found"});
          const model=decode(store.get(company,key));
          if(!model)return json(404,{error:"not_found"});
          const result=classify(model,raw.data.text);
          return result?json(200,result):json(400,{error:"invalid_model_text"});
        }
        return json(405,{error:"method_not_allowed"});
      }
      if(req.method==="GET"&&path==="/api/me")return json(200,{email:actor,companies:store.memberships(actor),resume:store.resume(actor)});
      if(req.method==="PUT"&&path==="/api/me/resume"){
        const raw=await bodyJSON(req);
        if(!raw.data)return json(raw.status,{error:"invalid_body"});
        const {account,company,kind,key,section=null}=raw.data;
        if(store.who(session,now())!==actor)return json(401,{error:"sign_in_required"});
        if(account!==actor)return json(409,{error:"account_changed"});
        if(typeof company!=="string"||!identityPattern.test(company)||
           (section!==null && (!workspaceSections.has(section)||(kind==="record"&&section!=="database")||(kind==="workflow"&&section!=="automations")))||
           (kind==="company"?key!==null:
            !["record","workflow"].includes(kind)||typeof key!=="string"||!recordPattern.test(key)))
          return json(400,{error:"invalid_resume"});
        return store.setResume(actor,company,kind,key,section)?json(200,{ok:true}):json(404,{error:"not_found"});
      }
      if(req.method==="POST"&&path==="/api/github/repository"){
        const raw=await bodyJSON(req);
        if(!raw.data)return json(raw.status,{error:"invalid_body"});
        const {repository,token}=raw.data;
        const parts=typeof repository==="string"?repository.split("/"):[];
        if(parts.length!==2 || !parts.every(p=>repoPart.test(p)&&p!=="."&&p!=="..") ||
           (token!==undefined && token!=="" && (typeof token!=="string" || !ghKey.test(token))))
          return json(400,{error:"invalid_repository"});
        const headers={"accept":"application/vnd.github+json","x-github-api-version":"2026-03-10","user-agent":"TeleCloud-Private"};
        if(token)headers.authorization="Bearer "+token;
        try {
          const response=await githubFetch("https://api.github.com/repos/"+parts.map(encodeURIComponent).join("/"),
            {method:"GET",headers,redirect:"error",signal:AbortSignal.timeout(6000)});
          if(!response.ok)return json(response.status===429?429:502,{error:"github_repository_unavailable"});
          const repo=await response.json();
          return json(200,{name:repo.full_name,branch:repo.default_branch,private:repo.private===true,archived:repo.archived===true});
        }catch{return json(502,{error:"github_repository_unavailable"});}
      }
      const mediaRoute=/^\/api\/companies\/([^/]+)\/(files(?:\/([^/]+))?|events)$/.exec(path);
      if(mediaRoute){
        const [,company,slot,key]=mediaRoute;
        if(!identityPattern.test(company)||(key&&!recordPattern.test(key)))return json(404,{error:"not_found"});
        const role=store.role(actor,company);
        if(!role)return json(404,{error:"not_found"});
        if(req.method==="GET"&&slot==="events"){
          if(req.headers.origin&&req.headers.origin!==origin)return json(403,{error:"bad_origin"});
          if(subscribers.size>=24 || Array.from(subscribers.values()).filter(v=>v.actor===actor).length>=3)
            return json(429,{error:"event_stream_limit"},{"retry-after":"10"});
          res.writeHead(200,{"content-type":"text/event-stream; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff","x-accel-buffering":"no"});
          const latest=store.latestActivity(company);
          const last=req.headers["last-event-id"];
          const parsed=typeof last==="string"&&/^[0-9]{1,15}$/.test(last)?Number(last):null;
          const state={session,actor,company,res,tail:parsed!==null&&parsed<=latest?parsed:latest,heartbeat:now()};
          subscribers.set(res,state);
          res.on("close",()=>subscribers.delete(res));
          sendEvent(state,"ready",{revision:latest});
          flushEvents();
          return;
        }
        if(req.method==="GET"){
          if(!key)return json(200,store.fileList(company));
          const file=store.file(company,key);
          if(!file)return json(404,{error:"not_found"});
          return send(200,Buffer.from(file.bytes),{"content-type":"application/octet-stream","content-disposition":'attachment; filename="'+key+'"',etag:'"'+file.revision+'"'});
        }
        if(!key || !["PUT","DELETE"].includes(req.method))return json(405,{error:"method_not_allowed"});
        if(role!=="write")return json(403,{error:"read_only"});
        const match=req.headers["if-match"],none=req.headers["if-none-match"];
        const pre=none==="*"&&match===undefined&&filePut?"new":none===undefined&&versionPattern.test(match??"")?match.slice(1,-1):null;
        if(!pre)return json(428,{error:"revision_required"});
        let data=null;
        if(filePut){
          if(heldUploads>=4)return json(429,{error:"try_later"},{"retry-after":"10"});
          heldUploads++;
          try{data=await splitStream(req,MAX_FILE_BYTES);}finally{heldUploads--;}
          if(data===null)return json(413,{error:"body_limit"});
          if(!store.who(session,now())||store.role(actor,company)!=="write")return json(403,{error:"read_only"});
        }
        const result=store.fileChange(company,key,actor,pre,data);
        if(result.error)return json(result.error,{error:result.error===412?"record_changed":"file_storage_limit"});
        flushEvents();
        return json(pre==="new"?201:200,result,{etag:'"'+result.revision+'"'});
      }
      const automation=/^\/api\/companies\/([^/]+)\/(workflows(?:\/([^/]+)(?:\/(run))?)?|runs)$/.exec(path);
      if(automation){
        const [,company,part,key,action]=automation;
        if(!identityPattern.test(company)||(key&&!recordPattern.test(key)))return json(404,{error:"not_found"});
        const role=store.role(actor,company);
        if(!role)return json(404,{error:"not_found"});
        if(req.method==="GET"&&!key)return part==="runs"?json(200,{runs:store.runs(company)}):json(200,{workflows:store.workflows(company)});
        if(role!=="write")return json(403,{error:"read_only"});
        if(req.method==="PUT"&&key&&!action){
          const raw=await bodyJSON(req);
          if(!raw.data)return json(raw.status,{error:"invalid_body"});
          const config=validateWorkflow(raw.data);
          if(!config)return json(400,{error:"invalid_workflow"});
          return store.setWorkflow(company,key,actor,config,now())?json(200,{ok:true}):json(409,{error:"workflow_limit"});
        }
        if(req.method==="POST"&&key&&action){
          const keyHeader=req.headers["idempotency-key"];
          if(!runPattern.test(typeof keyHeader==="string"?keyHeader:""))return json(400,{error:"idempotency_required"});
          const result=store.run(company,key,actor,"manual",keyHeader,now());
          flushEvents();
          return result?json(200,result):json(404,{error:"not_found"});
        }
        return json(405,{error:"method_not_allowed"});
      }
      const route=/^\/api\/companies\/([^/]+)\/(records(?:\/([^/]+))?|activity)$/.exec(path);
      if(!route||!identityPattern.test(route[1])||(route[3]&&!recordPattern.test(route[3])))
        return json(404,{error:"not_found"});
      const [,company,part,key]=route;
      const role=store.role(actor,company);
      if(!role)return json(404,{error:"not_found"});
      if(req.method==="GET"){
        if(part==="activity")return json(200,{activity:store.history(company)});
        if(!key)return json(200,{records:store.list(company)});
        const row=store.get(company,key);
        return row?json(200,{key,value:JSON.parse(row.body),revision:row.revision},{etag:'"'+row.revision+'"'}):json(404,{error:"not_found"});
      }
      if(!key || !["PUT","DELETE"].includes(req.method))return json(405,{error:"method_not_allowed"});
      if(role!=="write")return json(403,{error:"read_only"});
      const match=req.headers["if-match"],none=req.headers["if-none-match"];
      const pre=none==="*"&&match===undefined&&req.method==="PUT"?"new":
        none===undefined&&versionPattern.test(match??"")?match.slice(1,-1):null;
      if(!pre)return json(428,{error:"revision_required"});
      let body=null;
      if(req.method==="PUT"){
        const raw=await bodyJSON(req);
        if(!raw.data)return json(raw.status,{error:"invalid_body"});
        body=JSON.stringify(raw.data);
        if(!store.who(session,now())||store.role(actor,company)!=="write")return json(403,{error:"read_only"});
        if(Buffer.byteLength(body)>MAX_BODY)return json(413,{error:"body_limit"});
      }
      const changed=store.change(company,key,actor,pre,body);
      if(changed.error)return json(changed.error,{error:changed.error===412?"record_changed":"company_record_limit"});
      flushEvents();
      return json(pre==="new"?201:200,changed,{etag:'"'+changed.revision+'"'});
    } catch { if(!res.headersSent)json(503,{error:"temporarily_unavailable"});else res.end(); }
  });
  const eventPump=setInterval(flushEvents,1000);
  eventPump.unref();
  const close=server.close.bind(server);
  server.close=(...args)=>{
    clearInterval(eventPump);
    for(const state of subscribers.values())state.res.end();
    subscribers.clear();
    return close(...args);
  };
  return server;
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  process.umask(0o077);
  const env=process.env;
  const store=new Store(env.TC_DB??"data/telecloud.sqlite");
  const origin=env.TC_ORIGIN??"https://localhost:8443";
  const bind=env.TC_BIND??"127.0.0.1";
  const port=Number(env.TC_PORT??"8443");
  if(!["127.0.0.1","::1"].includes(bind)&&(!env.TC_ORIGIN||!env.TC_ALLOW_LAN||env.TC_ALLOW_LAN!=="yes"))
    throw new Error("For private LAN only, configure TC_ORIGIN and set TC_ALLOW_LAN=yes");
  const server=createTeleCloud({store,origin,tls:{key:readFileSync(env.TC_KEY??"data/key.pem"),cert:readFileSync(env.TC_CERT??"data/cert.pem")}});
  const checkSchedule=()=>{try{store.tick(Date.now());}catch{console.error("Scheduled check temporarily unavailable");}};
  const scheduler=setInterval(checkSchedule,15_000);
  scheduler.unref();
  server.on("close",()=>clearInterval(scheduler));
  server.listen(port,bind,()=>{
    checkSchedule();
    console.log("TeleCloud private server: "+origin+" ("+bind+")");
  });
  for(const signal of ["SIGINT","SIGTERM"]){process.on(signal,()=>server.close(()=>store.close()));}
}
