const assert=require("node:assert/strict");
const origin="http://127.0.0.1:5000";
const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=","base64");
const mode=process.env.SWAYAM_POSTIZ_PHASE;
const accounts=["studio","agency"];
async function request(path,{method="GET",headers={},body,status=[200,201]}={}){
  assert.ok(path.startsWith("/")&&!path.startsWith("//"));
  const r=await fetch(origin+path,{method,headers,body,redirect:"error",signal:AbortSignal.timeout(10000)});
  assert.ok(status.includes(r.status),`${method} ${path} returned ${r.status}`);
  return r;
}
async function account(name){
  const email=name+"@swayam-fixture.test";
  const credentials={email,password:"swayam-synthetic-fixture-password-only",provider:"LOCAL"};
  const a=await request("/api/auth/"+(mode==="seed"?"register":"login"),{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify(mode==="seed"?{...credentials,company:"Synthetic "+name}:credentials)
  });
  const auth=a.headers.get("auth");
  assert.ok(auth,"real Postiz issued a local fixture session");
  const org=a.headers.get("showorg");
  const cookie="auth="+auth+(org?"; showorg="+org:"");
  const info=await (await request("/api/user/self",{headers:{cookie}})).json();
  assert.equal(info.email,email);
  assert.ok(info.publicApi&&info.orgId);
  const headers={Authorization:info.publicApi};
  const who=await (await request("/api/public/v1/me",{headers})).json();
  assert.equal(who.organization.id,info.orgId);
  return {id:info.orgId,headers};
}
async function main(){
  assert.ok(["seed","verify"].includes(mode));
  const teams={};
  for(const name of accounts)teams[name]=await account(name);
  assert.notEqual(teams.studio.id,teams.agency.id);
  assert.notEqual(teams.studio.headers.Authorization,teams.agency.headers.Authorization);
  if(mode==="seed"){
    for(const name of accounts){
      const form=new FormData();
      form.append("file",new Blob([png],{type:"image/png"}),name+"-fixture.png");
      await request("/api/public/v1/upload",{method:"POST",headers:teams[name].headers,body:form});
    }
  }
  const ids=[];
  for(const name of accounts){
    const list=await (await request("/api/public/v1/media?page=1",{headers:teams[name].headers})).json();
    assert.ok(Array.isArray(list.results),"real media list");
    assert.equal(list.results.length,1,"only own fixture visible");
    const item=list.results[0];
    assert.ok(item.id&&item.path);
    ids.push(item.id);
    const url=new URL(item.path,origin);
    assert.ok(url.pathname.startsWith("/uploads/"));
    const download=await request(url.pathname,{headers:teams[name].headers,status:[200,401,403,404]});
    assert.equal(download.status,200,"owner fixture should download");
    assert.deepEqual(Buffer.from(await download.arrayBuffer()),png);
    const anonymous=await request(url.pathname,{status:[200,401,403,404]});
    console.log("Direct upload URL without auth:",anonymous.status===200?"AVAILABLE: not tenant-private":"access denied");
    await anonymous.body?.cancel();
  }
  assert.notEqual(ids[0],ids[1]);
  console.log("Real Postiz organization media isolation and data bytes:",mode,"PASS");
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
