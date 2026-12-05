const $=id=>document.getElementById(id);
const recordPattern=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
let user=null,record=null,events=null,refreshTimer=null,screen="overview";
const menu=$("workspace-menu");
const menuItems=[...menu.querySelectorAll("[data-screen]")];
const panels=[...document.querySelectorAll("[data-section]")];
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
  invalid_training_examples:"Use 2 to 5 labels and at least two distinct examples per label",
  invalid_model_text:"Enter a message up to 300 characters",
  model_exists:"That model name already exists. Choose a new name",
  invalid_workflow:"Check the steps and use 0 or at least 15 minutes",
  workflow_limit:"This company reached its workflow limit",
  file_storage_limit:"This company reached its file storage limit",
  body_limit:"This file or request is too large",
  github_repository_unavailable:"Could not access that GitHub repository",
  invalid_repository:"Enter owner/repository and a valid GitHub token if needed"
}[error]||"Request could not be completed";}
async function api(path,method="GET",data,extra={}){
  const headers={...extra};
  if(data!==undefined)headers["content-type"]="application/json";
  const r=await fetch(path,{method,headers,body:data===undefined?undefined:JSON.stringify(data),cache:"no-store"});
  return {r,data:await r.json()};
}
let resumeWrites=Promise.resolve();
function remember(company,kind="company",key=null,section=screen){
  const identity=user;
  if(!identity||!company)return;
  // Keep local click order even if requests have different network timings.
  resumeWrites=resumeWrites.then(async()=>{
    if(user!==identity)return;
    await api("/api/me/resume","PUT",{account:identity.email,company,kind,key,section});
  }).catch(()=>{});
}
function requireOk(x){if(!x.r.ok)throw new Error(msg(x.data.error));return x.data;}
function workspace(on){$("auth").hidden=on;$("workspace").hidden=!on;$("sign-out").hidden=!on;}
function loginForm(recovery){
  $("login").hidden=recovery;$("recover").hidden=!recovery;$("new-code").hidden=true;
  $("code-text").textContent="";$("code").value="";$("new-password").value="";
}
function current(){return $("company").value;}
function updateAccess(){
  const role=user?.companies.find(c=>c.company===current())?.role;
  $("access-account").textContent=user?.email??"";
  $("access-role").textContent=role==="write"?"Can view and edit this company.":role==="read"?"Can view this company. Editing is disabled.":"No access to this company.";
}
function showScreen(name,save=false){
  const item=menuItems.find(b=>b.dataset.screen===name)??menuItems[0];
  screen=item.dataset.screen;
  for(const panel of panels)panel.hidden=panel.id!=="section-"+screen||!current();
  for(const button of menuItems){
    if(button===item)button.setAttribute("aria-current","page");else button.removeAttribute("aria-current");
  }
  $("screen-title").textContent=item.textContent;
  $("screen-title").hidden=!current();
  $("no-company").hidden=!!current();
  menu.hidden=!current();
  updateAccess();
  if(screen==="server")checkServer();
  if(screen==="backend")$("backend-route").textContent=companyPath(current(),"records");
  if(screen==="ai-training")loadModels().catch(e=>report(e.message,true));
  if(save){
    const selectedRecord=screen==="database"&&record?.etag&&record.key;
    const selectedWorkflow=screen==="automations"&&$("flow-list").value&&$("flow-list").value===$("workflow").value;
    if(selectedRecord)remember(current(),"record",selectedRecord);
    else if(selectedWorkflow)remember(current(),"workflow",$("flow-list").value);
    else remember(current());
    menu.open=false;
    $("screen-title").focus();
  }
}
for(const item of menuItems)item.onclick=()=>showScreen(item.dataset.screen,true);
menu.addEventListener("keydown",event=>{
  if(event.key==="Escape"&&menu.open){menu.open=false;menu.querySelector("summary").focus();}
});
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
  const [records,activity,flows,runs,files]=await Promise.all([api(companyPath(c,"records")),api(companyPath(c,"activity")),api(companyPath(c,"workflows")),api(companyPath(c,"runs")),api(companyPath(c,"files"))]);
  if(!user || c!==current())return;
  const docs=requireOk(records).records;
  $("none").hidden=docs.length>0;
  rowList($("records"),docs,(li,row)=>{
    const b=document.createElement("button");b.type="button";b.textContent=row.key;
    b.onclick=()=>{$("record").value=row.key;loadRecord();};li.append(b);
  });
  showFlows(requireOk(flows).workflows,requireOk(runs).runs);
  showFiles(c,requireOk(files));
  const entries=requireOk(activity).activity;
  $("no-activity").hidden=entries.length>0;
  rowList($("activity"),entries,(li,row)=>{
    li.textContent=row.event+" "+row.key+" · "+row.actor;
  });
}
async function logInState(){
  const x=await api("/api/me");
  if(!x.r.ok){workspace(false);return;}
  user=x.data;
  $("company").replaceChildren(...user.companies.map(c=>new Option(c.company,c.company)));

  const identity=user;
  record=null;$("record").value="";$("value").value="{}";
  $("workflow").value="";$("interval").value=0;$("steps").value=$("steps").defaultValue;
  const resume=user.resume;
  if(resume&&user.companies.some(c=>c.company===resume.company))$("company").value=resume.company;
  const selected=current();
  const defaultScreen=resume?.kind==="record"?"database":resume?.kind==="workflow"?"automations":"overview";
  workspace(true);showScreen(resume?.section??defaultScreen);controls();watch();
  await loadCompany();
  if(user!==identity||current()!==selected||!resume||resume.company!==selected)return;
  if(screen==="database"&&resume.kind==="record"&&!$("record").value){
    $("record").value=resume.key;
    await loadRecord(false);
  }else if(screen==="automations"&&resume.kind==="workflow"&&!$("workflow").value){
    fillWorkflow(resume.key);
  }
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
    requireOk(await api("/api/logout","POST",{}));user=null;record=null;stopEvents();workspace(false);loginForm(false);
    $("value").value="{}";$("record").value="";$("records").replaceChildren();$("activity").replaceChildren();
    clearExtras();$("github-result").textContent="";$("runs").replaceChildren();flows=[];$("flow-list").replaceChildren();report("Signed out");
  }catch(e){report(e.message,true);}
};
$("company").onchange=()=>{
  record=null;$("record").value="";$("value").value="{}";$("workflow").value="";$("interval").value=0;
  $("steps").value=$("steps").defaultValue;
  for(const id of ["records","files","activity","runs","flow-list"])$(id).replaceChildren();
  $("file-input").value="";$("file-name").value="";$("space").textContent="";
  clearExtras();flows=[];controls();report("");
  showScreen(screen);remember(current());watch();loadCompany().catch(e=>report(e.message,true));
};
$("record").oninput=()=>{record=null;controls();};
async function loadRecord(savePosition=true){
  const identity=user,c=current(),key=$("record").value.trim();
  if(!recordPattern.test(key)){report("Enter a valid record name",true);return;}
  try{
    const x=await api(companyPath(c,"records/"+key));
    if(user!==identity||c!==current()||key!==$("record").value.trim())return;
    if(x.r.status===404){
      if(!savePosition){$("record").value="";controls();return;}
      record={key,etag:null};$("value").value="{}";report("New record: "+key);}
    else {const item=requireOk(x);record={key,etag:x.r.headers.get("etag")};$("value").value=JSON.stringify(item.value,null,2);report("Loaded "+key);if(savePosition&&screen==="database")remember(c,"record",key,"database");}
    controls();
  }catch(e){report(e.message,true);}
}
$("load").onclick=()=>loadRecord();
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
    record={key:entry.key,etag:x.r.headers.get("etag")};if(screen==="database")remember(c,"record",entry.key,"database");controls();report("Saved "+entry.key);await loadCompany();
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
function stopEvents(){
  events?.close();events=null;clearTimeout(refreshTimer);refreshTimer=null;
}
function watch(){
  stopEvents();
  const c=current();if(!c||!user)return;
  $("live").textContent="Connecting live updates";
  const stream=new EventSource(companyPath(c,"events"));
  events=stream;
  const refresh=()=>{
    if(events!==stream||refreshTimer)return;
    refreshTimer=setTimeout(()=>{
      refreshTimer=null;
      if(events===stream)loadCompany().catch(e=>report(e.message,true));
    },120);
  };
  stream.addEventListener("ready",()=>{
    if(events===stream){$("live").textContent="Live updates connected";refresh();}
  });
  stream.addEventListener("change",refresh);
  stream.addEventListener("refresh",refresh);
  stream.addEventListener("access-ended",()=>{
    if(events!==stream)return;
    stopEvents();user=null;record=null;workspace(false);loginForm(false);report("Access changed. Sign in again.",true);
  });
  stream.onerror=()=>{if(events===stream)$("live").textContent="Live updates reconnecting";};
}
let fileLimit=0;
function showFiles(c,info){
  fileLimit=info.perFileLimit;
  $("space").textContent=info.files.length+" files · "+(info.used/1048576).toFixed(2)+" of "+Math.round(info.limit/1048576)+" MiB";
  $("upload").hidden=!mayWrite();
  rowList($("files"),info.files,(li,row)=>{
    const link=document.createElement("a");
    link.href=companyPath(c,"files/"+row.key);link.textContent=row.key;
    li.append(link);
    if(mayWrite()){
      const b=document.createElement("button");b.type="button";b.textContent="Delete";
      b.setAttribute("aria-label","Delete "+row.key);
      b.onclick=async()=>{
        if(!confirm("Delete "+row.key+"?"))return;
        try{
          requireOk(await api(companyPath(c,"files/"+row.key),"DELETE",undefined,{"if-match":'"'+row.revision+'"'}));
          if(user&&c===current()){report("File deleted");await loadCompany();}
        }catch(e){report(e.message,true);}
      };
      li.append(b);
    }
  });
}
$("file-input").onchange=()=>{
  const file=$("file-input").files[0];
  if(file && recordPattern.test(file.name))$("file-name").value=file.name;
};
$("upload").onsubmit=async e=>{
  e.preventDefault();
  const c=current(),file=$("file-input").files[0],key=$("file-name").value.trim();
  if(!mayWrite())return;
  if(!file||!recordPattern.test(key)){report("Choose a file and use letters, numbers, dots, dashes, or underscores in its name",true);return;}
  if(fileLimit&&file.size>fileLimit){report("Files can be up to "+Math.round(fileLimit/1048576)+" MiB",true);return;}
  $("upload-button").disabled=true;
  try{
    const r=await fetch(companyPath(c,"files/"+key),{method:"PUT",
      headers:{"content-type":"application/octet-stream","if-none-match":"*"},body:file});
    requireOk({r,data:await r.json()});
    if(user&&c===current()){$("file-input").value="";$("file-name").value="";report("File uploaded");await loadCompany();}
  }catch(e){report(e.message,true);}finally{$("upload-button").disabled=false;}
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
function fillWorkflow(key){
  const f=flows.find(v=>v.key===key);if(!f)return false;
  $("flow-list").value=f.key;
  $("workflow").value=f.key;$("interval").value=f.everyMinutes;$("steps").value=JSON.stringify(f.steps,null,2);
  return true;
}
$("flow-list").onchange=()=>{
  const key=$("flow-list").value;
  if(fillWorkflow(key))remember(current(),"workflow",key);
};
$("automation").onsubmit=async e=>{
  e.preventDefault();const c=current(),key=$("workflow").value.trim();
  if(!recordPattern.test(key)){report("Enter a valid workflow name",true);return;}
  try{
    const steps=JSON.parse($("steps").value);
    requireOk(await api(companyPath(c,"workflows/"+key),"PUT",{steps,everyMinutes:Number($("interval").value)}));
    if(screen==="automations"&&c===current()&&key===$("workflow").value)remember(c,"workflow",key,"automations");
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


function clearExtras(){
  for(const id of ["model-examples","model-input","model-name"])$(id).value="";
  for(const id of ["backend-status","server-status","model-result"])$(id).textContent="";
  $("model-select").replaceChildren();syncModel();
}
async function checkServer(){
  const identity=user;
  if(!identity)return;
  $("server-status").textContent="Checking…";
  try{
    const info=requireOk(await api("/api/server/status"));
    if(user===identity)$("server-status").textContent="Reachable · worker up for "+info.uptimeSeconds+" seconds · "+info.datastore+" database";
  }catch{if(user===identity)$("server-status").textContent="Could not reach the signed-in server";}
}
$("server-refresh").onclick=checkServer;
$("backend-check").onclick=async()=>{
  const identity=user,c=current();
  try{
    const result=requireOk(await api(companyPath(c,"records")));
    if(user===identity&&c===current())$("backend-status").textContent="Connected · "+result.records.length+" saved records";
  }catch(e){if(user===identity&&c===current())$("backend-status").textContent=e.message;}
};
function syncModel(){
  const name=$("model-select").value;
  const enabled=!!(name&&current()&&user);
  $("model-run").disabled=!enabled;
  $("model-export").hidden=!enabled;
  if(enabled)$("model-export").href=companyPath(current(),"models/"+name);
  else $("model-export").removeAttribute("href");
  $("model-save").disabled=!user?.companies.some(x=>x.company===current()&&x.role==="write");
}
$("model-select").onchange=()=>{$("model-result").textContent="";syncModel();};
async function loadModels(preferred){
  const c=current(),identity=user;
  if(!identity||!c)return;
  syncModel();
  const result=requireOk(await api(companyPath(c,"models")));
  if(user!==identity||c!==current())return;
  const select=$("model-select"),prior=preferred||select.value;
  select.replaceChildren(...result.models.map(name=>new Option(name,name)));
  if(result.models.includes(prior))select.value=prior;
  syncModel();
}
$("model-example").onclick=()=>{
  $("model-examples").value=[
    "Billing | My invoice shows another charge",
    "Billing | Send the receipt for this charge",
    "Support | Help with my account login",
    "Support | My account password does not work"
  ].join("\n");
};
$("model-train").onsubmit=async event=>{
  event.preventDefault();
  const identity=user,c=current(),name=$("model-name").value.trim();
  const examples=$("model-examples").value.split(/\r?\n/).filter(x=>x.trim()).map(line=>{
    const cut=line.indexOf("|");
    return cut<0?{}:{label:line.slice(0,cut).trim(),text:line.slice(cut+1).trim()};
  });
  $("model-save").disabled=true;
  try{
    await api(companyPath(c,"models/"+name),"PUT",{examples}).then(requireOk);
    if(user!==identity||c!==current())return;
    $("model-examples").value="";
    await loadModels(name);
    if(user===identity&&c===current())$("model-result").textContent="Model saved: "+name;
  }catch(e){if(user===identity&&c===current())report(e.message,true);}
  finally{if(user===identity&&c===current())syncModel();}
};
$("model-predict").onsubmit=async event=>{
  event.preventDefault();
  const identity=user,c=current(),name=$("model-select").value;
  try{
    const data=requireOk(await api(companyPath(c,"models/"+name+"/predict"),"POST",{text:$("model-input").value.trim()}));
    if(user===identity&&c===current()&&name===$("model-select").value)
      $("model-result").textContent=data.label?"Result: "+data.label:"Not enough matching examples to label this message.";
  }catch(e){if(user===identity&&c===current())report(e.message,true);}
};
