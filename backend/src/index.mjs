import { DurableObject } from "cloudflare:workers";
import { authorize, projectPattern, validRoot } from "./auth.mjs";
import * as dashboard from "./dashboard.mjs";

const MAX_DOCUMENTS = 32;
const MAX_BYTES = 8192;
const MAX_SOCKETS = 16;
const keyPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const timer = () => Math.floor(Date.now()/1000);
const reply = (body, status=200, headers={}) => Response.json(body,{status,headers:{
  "cache-control":"no-store","x-content-type-options":"nosniff",...headers
}});
const fail = (error,status) => reply({error},status);
const matchTag = /^"[1-9][0-9]{0,14}"$/;

export default {
  async fetch(request, env) {
    const url=new URL(request.url);
    if (request.method==="GET" && ["/","/dashboard.css","/dashboard.js"].includes(url.pathname)) {
      const [content,type]=url.pathname==="/" ? [dashboard.html,"text/html"] :
        url.pathname.endsWith(".css") ? [dashboard.css,"text/css"] : [dashboard.js,"text/javascript"];
      return new Response(content,{headers:{"content-type":type+"; charset=UTF-8","cache-control":"no-store",
        "x-content-type-options":"nosniff","referrer-policy":"no-referrer",
        "content-security-policy":"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' "+(url.protocol==="https:"?"wss://":"ws://")+url.host+"; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"}});
    }
    if (url.pathname==="/health" && request.method==="GET") {
      return validRoot(env.TELECLOUD_ROOT_KEY)
        ? reply({service:"telecloud",api:1}) : fail("not_configured",503);
    }
    const p=/^\/v1\/projects\/([^/]+)\/(events|export|documents\/([^/]+))$/.exec(url.pathname);
    if (!p || !projectPattern.test(p[1]) || (p[3] && !keyPattern.test(p[3]))) return fail("not_found",404);
    const isDocument=!!p[3];
    const allowed=isDocument ? ["GET","PUT","DELETE"] : ["GET"];
    if (!allowed.includes(request.method)) return reply({error:"method_not_allowed"},405,{allow:allowed.join(", ")});
    if (!validRoot(env.TELECLOUD_ROOT_KEY)) return fail("not_configured",503);
    const protocols=request.headers.get("sec-websocket-protocol")?.split(",").map(part=>part.trim())??[];
    const browser=protocols[0]==="telecloud.v1";
    if(browser && (p[2]!=="events" || protocols.length!==2 || request.headers.get("origin")!==url.origin)) return fail("unauthorized",401);
    const authorization=browser ? "Bearer "+protocols[1] : request.headers.get("authorization");
    const access=await authorize(env.TELECLOUD_ROOT_KEY,p[1],authorization,request.method!=="GET");
    if (!access) return reply({error:"unauthorized"},401,{"www-authenticate":"Bearer"});
    const headers=new Headers(request.headers);
    headers.delete("authorization");
    headers.delete("sec-websocket-protocol");
    headers.delete("x-telecloud-browser");
    if (browser) headers.set("x-telecloud-browser","1");
    headers.set("x-telecloud-expires",String(access.expires));
    try { return await env.PROJECTS.getByName(p[1]).fetch(new Request(request,{headers})); }
    catch { return fail("temporarily_unavailable",503); }
  }
};

export class ProjectStore extends DurableObject {
  constructor(ctx,env) {
    super(ctx,env);
    this.sql=ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS documents (name TEXT PRIMARY KEY, json TEXT NOT NULL, rev INTEGER NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS revision (id INTEGER PRIMARY KEY CHECK (id = 0), value INTEGER NOT NULL)");
    this.sql.exec("INSERT OR IGNORE INTO revision (id, value) VALUES (0, 0)");
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping","pong"));
  }

  async fetch(request) {
    const route=new URL(request.url).pathname.split("/");
    const action=route[4];
    if (action==="events") return this.connect(request);
    if (action==="export") {
      const documents=this.sql.exec("SELECT name,json,rev FROM documents ORDER BY name").toArray()
        .map(row=>({key:row.name,value:JSON.parse(row.json),revision:row.rev}));
      return reply({format:"telecloud-export-v1",revision:this.revision(),documents});
    }

    const key=route[5];
    if (request.method==="GET") {
      const row=this.row(key);
      return row ? reply({key,value:JSON.parse(row.json),revision:row.rev},200,{etag:'"'+row.rev+'"'}):fail("not_found",404);
    }

    const write=request.method==="PUT";
    const tag=request.headers.get("if-match");
    const create=write && request.headers.get("if-none-match")==="*" && tag===null;
    if (!create && (!matchTag.test(tag??"") || request.headers.has("if-none-match"))) {
      return fail("valid_precondition_required",428);
    }
    let json;
    if(write) {
      if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json") return fail("json_required",415);
      const parsed=await boundedJson(request);
      if(parsed.error) return fail(parsed.error,parsed.status);
      json=parsed.json;
    }
    const changed=this.ctx.storage.transactionSync(()=>{
      const current=this.row(key);
      if ((create && current) || (!create && (!current || tag!=='"'+current.rev+'"'))) {
        return {error:"stale_revision",status:412};
      }
      if (create && this.sql.exec("SELECT count(*) AS total FROM documents").one().total>=MAX_DOCUMENTS) {
        return {error:"project_capacity",status:409};
      }
      const revision=this.sql.exec("UPDATE revision SET value=value+1 WHERE id=0 RETURNING value").one().value;
      if (write) this.sql.exec("INSERT INTO documents (name,json,rev) VALUES (?,?,?) ON CONFLICT(name) DO UPDATE SET json=excluded.json, rev=excluded.rev",key,json,revision);
      else this.sql.exec("DELETE FROM documents WHERE name=?",key);
      return {revision};
    });
    if(changed.error) return fail(changed.error,changed.status);
    this.broadcast({type:write?"put":"delete",key,revision:changed.revision});
    return reply({key,revision:changed.revision},create?201:200,{etag:'"'+changed.revision+'"'});
  }

  revision() { return this.sql.exec("SELECT value FROM revision WHERE id=0").one().value; }
  row(key) { return this.sql.exec("SELECT json,rev FROM documents WHERE name=?",key).toArray()[0]; }

  connect(request) {
    if (request.headers.get("upgrade")?.toLowerCase()!=="websocket") return fail("websocket_required",426);
    const expires=Number(request.headers.get("x-telecloud-expires"));
    if (!Number.isSafeInteger(expires) || expires<=timer()) return fail("unauthorized",401);
    const sockets=this.ctx.getWebSockets().filter(socket=>this.active(socket));
    if(sockets.length>=MAX_SOCKETS) return fail("socket_capacity",429);
    const {0:client,1:server}=new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({expires});
    server.send(JSON.stringify({type:"ready",revision:this.revision()}));
    const headers=request.headers.get("x-telecloud-browser")==="1" ? {"sec-websocket-protocol":"telecloud.v1"} : undefined;
    return new Response(null,{status:101,webSocket:client,headers});
  }

  active(socket) {
    const expires=socket.deserializeAttachment()?.expires;
    if (Number.isSafeInteger(expires) && expires>timer()) return true;
    try { socket.close(1008,"Session expired"); } catch {}
    return false;
  }

  broadcast(evt) {
    const body=JSON.stringify(evt);
    for(const socket of this.ctx.getWebSockets()) {
      if(this.active(socket)) {
        try { socket.send(body); } catch { try { socket.close(1011,"Delivery failed"); } catch {} }
      }
    }
  }

  webSocketMessage(socket) {
    if(this.active(socket)) socket.close(1008,"Subscribe only");
  }
  webSocketClose(socket,code,reason) {
    try { socket.close(code,reason); } catch {}
  }
}

async function boundedJson(request) {
  const size=Number(request.headers.get("content-length")??"0");
  if(size>MAX_BYTES) return {error:"too_large",status:413};
  if(!request.body) return {error:"invalid_json",status:400};
  const reader=request.body.getReader();
  const decoder=new TextDecoder("utf-8",{fatal:true});
  let bytes=0, raw="";
  try {
    while(true) {
      const chunk=await reader.read();
      if(chunk.done) break;
      bytes+=chunk.value.byteLength;
      if(bytes>MAX_BYTES) {
        reader.cancel().catch(()=>{});
        return {error:"too_large",status:413};
      }
      raw+=decoder.decode(chunk.value,{stream:true});
    }
    raw+=decoder.decode();
    const content=JSON.parse(raw);
    if(content===null || typeof content!=="object" || Array.isArray(content)) return {error:"invalid_json",status:400};
    const json=JSON.stringify(content);
    return new TextEncoder().encode(json).length<=MAX_BYTES ? {json} : {error:"too_large",status:413};
  } catch { return {error:"invalid_json",status:400}; }
  finally { reader.releaseLock(); }
}
