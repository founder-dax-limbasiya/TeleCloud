const $=id=>document.getElementById(id);
const recordPattern=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
let user=null,record=null;
const report=(message,error=false)=>{
  $("notice").textContent=message;$("notice").hidden=!message;$("notice").classList.toggle("error",error);
};
function msg(error){return {
  invalid_credentials:"Email or password is incorrect",
  invalid_recovery:"Email or recovery code is incorrect",
  try_later:"Too many attempts. Try again in a minute",
  sign_in_required:"Sign in again",
  record_changed:"Record changed. Load it again before saving",
  company_record_limit:"This company reached its record limit",
  invalid_workflow:"Check the steps and use 0 or at least 15 minutes",
  workflow_limit:"This company reached its workflow limit",
  github_repository_unavailable:"Could not access that GitHub repository",
  invalid_repository:"Enter owner/repository and a valid GitHub token if needed"
}[error]||"Request could not be completed";}
async function api(path,method="GET",data,extra={}){
  const headers={...extra};
  if(data!==undefined)headers["content-type"]="application/json";
  const r=await fetch(path,{method,headers,body:data===undefined?undefined:JSON.stringify(data),cache:"no-store"});
  return {r,data:await r.json()};
}
function requireOk(x){if(!x.r.ok)throw new Error(msg(x.data.error));return x.data;}
function workspace(on){$("auth").hidden=on;$("workspace").hidden=!on;$("sign-out").hidden=!on;}
function loginForm(recovery){
  $("login").hidden=recovery;$("recover").hidden=!recovery;$("new-code").hidden=true;
  $("code-text").textContent="";$("code").value="";$("new-password").value="";
}
function current(){return $("company").value;}
function companyPath(c,part){return "/api/companies/"+c+"/"+part;}
function rowList(element,values,fn){element.replaceChildren(...values.map(value=>{
  const li=document.createElement("li");
  fn(li,value);return li;
}));}
function controls(){
 const role=user?.companies.find(c=>c.company===current())?.role;
 $("save").disabled=!record||role!=="write";$("delete").disabled=!record?.etag||role!=="write";
 $("revision").textContent=record?.etag ? "Revision "+record.etag.replaceAll('"',"") : record ? "New record" : "Load a record or enter a new name.";
}
async function loadCompany(){
  const c=current();if(!c)return;
  const [records,activity,flows,runs]=await Promise.all([api(companyPath(c,"records")),api(companyPath(c,"activity")),api(companyPath(c,"workflows")),api(companyPath(c,"runs"))]);
  if(!user || c!==current())return;
  const docs=requireOk(records).records;
  $("none").hidden=docs.length>0;
  rowList($("records"),docs,(li,row)=>{
    const b=document.createElement("button");b.type="button";b.textContent=row.key;
    b.onclick=()=>{$("record").value=row.key;loadRecord();};li.append(b);
  });
  showFlows(requireOk(flows).workflows,requireOk(runs).runs);
  rowList($("activity"),requireOk(activity).activity,(li,row)=>{
    li.textContent=row.event+" "+row.key+" · "+row.actor;
  });
}
async function logInState(){
  const x=await api("/api/me");
  if(!x.r.ok){workspace(false);return;}
  user=x.data;
  $("company").replaceChildren(...user.companies.map(c=>new Option(c.company,c.company)));
  workspace(true);controls();
  await loadCompany();
}
$("login").onsubmit=async e=>{
  e.preventDefault();const password=$("password").value;$("password").value="";
  try{requireOk(await api("/api/login","POST",{email:$("email").value,password}));await logInState();report("");}
  catch(error){report(error.message,true);}
};
$("forgot").onclick=()=>{$("recover-email").value=$("email").value;loginForm(true);report("");};
$("back").onclick=()=>{loginForm(false);report("");};
$("recover").onsubmit=async e=>{
  e.preventDefault();const password=$("new-password").value,code=$("code").value;
  $("code").value="";$("new-password").value="";
  try{
    const x=requireOk(await api("/api/recover","POST",{email:$("recover-email").value,password,code}));
    $("recover").hidden=true;$("new-code").hidden=false;$("code-text").textContent=x.recoveryCode;report("Password changed");
  }catch(error){report(error.message,true);}
};
$("saved-code").onclick=()=>{loginForm(false);report("Sign in with your new password");};
$("sign-out").onclick=async()=>{
  try{
    requireOk(await api("/api/logout","POST",{}));user=null;record=null;workspace(false);loginForm(false);
    $("value").value="{}";$("record").value="";$("records").replaceChildren();$("activity").replaceChildren();
    $("github-result").textContent="";$("runs").replaceChildren();flows=[];$("flow-list").replaceChildren();report("Signed out");
  }catch(e){report(e.message,true);}
};
$("company").onchange=()=>{
  record=null;$("record").value="";$("value").value="{}";$("workflow").value="";$("interval").value=0;controls();report("");
  loadCompany().catch(e=>report(e.message,true));
};
$("record").oninput=()=>{record=null;controls();};
async function loadRecord(){
  const c=current(),key=$("record").value.trim();
  if(!recordPattern.test(key)){report("Enter a valid record name",true);return;}
  try{
    const x=await api(companyPath(c,"records/"+key));
    if(!user||c!==current()||key!==$("record").value.trim())return;
    if(x.r.status===404){record={key,etag:null};$("value").value="{}";report("New record: "+key);}
    else {const item=requireOk(x);record={key,etag:x.r.headers.get("etag")};$("value").value=JSON.stringify(item.value,null,2);report("Loaded "+key);}
    controls();
  }catch(e){report(e.message,true);}
}
$("load").onclick=loadRecord;
$("editor").onsubmit=async e=>{
  e.preventDefault();if(!record)return;
  const c=current(),entry=record;
  try{
    let value;
    try{value=JSON.parse($("value").value);}catch{throw new Error("Enter valid JSON");}
    if(!value||typeof value!=="object"||Array.isArray(value))throw new Error("Use a JSON object");
    const x=await api(companyPath(c,"records/"+entry.key),"PUT",value,entry.etag?{"if-match":entry.etag}:{"if-none-match":"*"});
    requireOk(x);
    if(!user||c!==current()||record!==entry)return;
    record={key:entry.key,etag:x.r.headers.get("etag")};controls();report("Saved "+entry.key);await loadCompany();
  }catch(e){report(e.message,true);}
};
$("delete").onclick=async()=>{
  if(!record?.etag||!confirm("Delete "+record.key+"?"))return;
  const c=current(),entry=record;
  try{
    requireOk(await api(companyPath(c,"records/"+entry.key),"DELETE",undefined,{"if-match":entry.etag}));
    if(!user||c!==current()||record!==entry)return;
    record=null;$("value").value="{}";controls();report("Deleted "+entry.key);await loadCompany();
  }catch(e){report(e.message,true);}
};
$("github").onsubmit=async e=>{
  e.preventDefault();
  const repository=$("repo").value.trim(),token=$("github-token").value.trim();
  $("github-token").value="";$("github-result").textContent="Checking repository…";
  try{
    const x=requireOk(await api("/api/github/repository","POST",{repository,token}));
    $("github-result").textContent=x.name+" · "+(x.private?"Private":"Public")+" · Default branch: "+x.branch;
  }catch(error){$("github-result").textContent=error.message;}
};
let flows=[];
function mayWrite(){return user?.companies.find(c=>c.company===current())?.role==="write";}
function showFlows(items,runs){
  flows=items;
  $("flow-list").replaceChildren(new Option("Choose a workflow",""),...items.map(f=>new Option(f.key,f.key)));
  if(items.some(f=>f.key===$("workflow").value))$("flow-list").value=$("workflow").value;
  $("save-flow").disabled=!mayWrite();$("run").disabled=!mayWrite();
  rowList($("runs"),runs,(li,row)=>{li.textContent=row.key+" · "+row.trigger+" · "+row.outcome+(row.outcome==="failed"?" ("+row.detail+")":"");});
}
$("flow-list").onchange=()=>{
  const f=flows.find(v=>v.key===$("flow-list").value);if(!f)return;
  $("workflow").value=f.key;$("interval").value=f.everyMinutes;$("steps").value=JSON.stringify(f.steps,null,2);
};
$("automation").onsubmit=async e=>{
  e.preventDefault();const c=current(),key=$("workflow").value.trim();
  if(!recordPattern.test(key)){report("Enter a valid workflow name",true);return;}
  try{
    const steps=JSON.parse($("steps").value);
    requireOk(await api(companyPath(c,"workflows/"+key),"PUT",{steps,everyMinutes:Number($("interval").value)}));
    report("Workflow saved");await loadCompany();
  }catch(error){report(error.message,true);}
};
$("run").onclick=async()=>{
  const c=current(),key=$("workflow").value.trim();
  if(!recordPattern.test(key)){report("Save or select a workflow first",true);return;}
  const button=$("run");button.disabled=true;
  try{
    const x=requireOk(await api(companyPath(c,"workflows/"+key+"/run"),"POST",{},{"idempotency-key":crypto.randomUUID()}));
    report(x.detail,x.outcome!=="ok");await loadCompany();
  }catch(error){report(error.message,true);}finally{button.disabled=!mayWrite();}
};
logInState().catch(e=>report(e.message,true));
