import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { issue, authorize } from "../src/auth.mjs";

const root="32".repeat(32); // Test only.
const origin="http://telecloud.test";
const env={TELECLOUD_ROOT_KEY:root};
function runtime({durableObjectsPersist,...options}={}) {
  return new Miniflare({...convertV4MiniflareOptions({
    modules:["src/index.mjs","src/auth.mjs","src/dashboard.mjs"].map(path=>({type:"ESModule",path})),compatibilityDate:"2026-11-15",
    bindings:env,durableObjects:{PROJECTS:{className:"ProjectStore",useSQLite:true}},...options
  }),resourcePersistencePath:durableObjectsPersist});
}
function inbox(socket) {
  const pending=[], buffered=[];
  socket.addEventListener("message",event=>{
    const value=String(event.data);
    if(pending.length) pending.shift()(value);
    else buffered.push(value);
  });
  socket.accept();
  return ()=> buffered.length ? Promise.resolve(buffered.shift()) : new Promise(resolve=>pending.push(resolve));
}
async function requests(mf) {
  const write=await issue(root,"frameflow","w",300);
  const read=await issue(root,"frameflow","r",300);
  const other=await issue(root,"socialorbit","w",300);
  return {write,read,other, call(method,path,token,body,headers={}) {
    if(token) headers.authorization="Bearer "+token;
    if(body!==undefined) headers["content-type"]="application/json";
    return mf.dispatchFetch(origin+"/v1/projects/"+path,{method,headers,body});
  }};
}

test("token expiry, role, signature and project binding",async()=>{
  const key=await issue(root,"frameflow","r",60,100);
  assert.equal((await authorize(root,"frameflow","Bearer "+key,false,120))?.role,"r");
  assert.equal(await authorize(root,"frameflow","Bearer "+key,true,120),null);
  assert.equal(await authorize(root,"socialorbit","Bearer "+key,false,120),null);
  assert.equal(await authorize(root,"frameflow","Bearer "+key,false,160),null);
  const changed=key.slice(0,-1)+(key.endsWith("a")?"b":"a");
  assert.equal(await authorize(root,"frameflow","Bearer "+changed,false,120),null);
});

test("HTTPS API: auth, isolation, live changes, caps, conflict and reopen from SQLite",{timeout:35000},async()=>{
  const state=await mkdtemp(join(tmpdir(),"telecloud-do-"));
  let mf=runtime({durableObjectsPersist:state});
  let socket;
  try {
    const dashboard=await mf.dispatchFetch(origin+"/");
    assert.match(await dashboard.text(),/Project console/);
    assert.match(dashboard.headers.get("content-security-policy"),/frame-ancestors/);
    const health=await mf.dispatchFetch(origin+"/health");
    assert.equal(health.status,200);
    const {call,read,write,other}=await requests(mf);
    const prefix="frameflow/documents/presets";
    const settings='{"language":"ગુજરાતી","quality":720}';
    assert.equal((await call("GET",prefix,null)).status,401);
    assert.equal((await call("GET","socialorbit/documents/presets",write)).status,401);
    assert.equal((await call("PUT",prefix,read,settings)).status,401);
    assert.equal((await call("PUT",prefix,write,settings)).status,428);
    assert.equal((await call("GET",prefix,read)).status,404);
    assert.equal((await call("GET","frameflow/events",null,undefined,{upgrade:"websocket"})).status,401);
    assert.equal((await call("GET","frameflow/events",null,undefined,{
      upgrade:"websocket",origin:"https://untrusted.test","sec-websocket-protocol":"telecloud.v1, "+read
    })).status,401);
    const upgrade=await call("GET","frameflow/events",null,undefined,{
      upgrade:"websocket",origin,"sec-websocket-protocol":"telecloud.v1, "+read
    });
    assert.equal(upgrade.headers.get("sec-websocket-protocol"),"telecloud.v1");
    assert.equal(upgrade.status,101);
    socket=upgrade.webSocket;
    const next=inbox(socket);
    assert.deepEqual(JSON.parse(await next()),{type:"ready",revision:0});
    socket.send("ping");
    assert.equal(await next(),"pong");

    assert.equal((await call("PUT",prefix,write,"[]",{"if-none-match":"*"})).status,400);
    assert.equal((await call("PUT",prefix,write,'{"note":"'+"અ".repeat(3000)+'"}',{"if-none-match":"*"})).status,413);
    const made=await call("PUT",prefix,write,settings,{"if-none-match":"*"});
    assert.equal(made.status,201);
    assert.equal(made.headers.get("etag"),'"1"');
    assert.deepEqual(JSON.parse(await next()),{type:"put",key:"presets",revision:1});
    assert.equal((await call("GET","socialorbit/documents/presets",other)).status,404);
    const value=await call("GET",prefix,read);
    assert.deepEqual((await value.json()).value,JSON.parse(settings));
    const candidates=await Promise.all([1080,2160].map(quality=>
      call("PUT",prefix,write,JSON.stringify({quality}),{"if-match":'"1"'})));
    assert.deepEqual(candidates.map(r=>r.status).sort(),[200,412]);
    const updated=JSON.parse(await next());
    assert.equal(updated.revision,2);
    const exported=await call("GET","frameflow/export",read);
    const snapshot=await exported.json();
    assert.equal(snapshot.format,"telecloud-export-v1");
    assert.equal(snapshot.documents.length,1);
    assert.equal(snapshot.documents[0].revision,2);
    socket.close(1000,"Done");
    socket=undefined;
    await mf.dispose();
    mf=runtime({durableObjectsPersist:state});
    const reopened=await requests(mf);
    assert.equal((await reopened.call("GET",prefix,reopened.read)).headers.get("etag"),'"2"');
    assert.equal((await reopened.call("DELETE",prefix,reopened.write,undefined,{"if-match":'"2"'})).status,200);
    assert.equal((await reopened.call("GET",prefix,reopened.read)).status,404);

    for(let i=0;i<32;i++)
      assert.equal((await reopened.call("PUT","frameflow/documents/k"+i,reopened.write,'{}',{"if-none-match":"*"})).status,201);
    assert.equal((await reopened.call("PUT","frameflow/documents/overflow",reopened.write,'{}',{"if-none-match":"*"})).status,409);
  } finally {
    if(socket) socket.close(1000,"Done");
    await mf.dispose();
    await rm(state,{recursive:true,force:true});
  }
});
