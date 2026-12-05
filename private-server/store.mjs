import { DatabaseSync, backup } from "node:sqlite";
import { randomBytes, scryptSync, timingSafeEqual, createHash } from "node:crypto";
import { existsSync, mkdirSync, chmodSync, linkSync, unlinkSync, lstatSync, fstatSync, openSync, closeSync, renameSync } from "node:fs";
import { dirname } from "node:path";

export const workspaceSections=new Set(["overview","database","files","automations","access","integrations","server","backend","ai-training"]);
export const identityPattern=/^[a-z][a-z0-9-]{1,47}$/;
export const recordPattern=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
export const emailPattern=/^[a-z0-9][a-z0-9._%+-]{0,62}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
export const validEmail=value=>typeof value==="string" && value.length<=160 && emailPattern.test(value);
export const recoveryPattern=/^[A-Za-z0-9_-]{32}$/;
export const MAX_FILE_BYTES=8*1024*1024;
export const MAX_COMPANY_BYTES=64*1024*1024;
export const SESSION_MS=8*60*60*1000;
const options={N:32768,r:8,p:1,maxmem:64*1024*1024};
const hashSession=value=>createHash("sha256").update(value).digest("hex");
const fakeSalt=Buffer.from("03".repeat(16),"hex");

export function accountPassword(password) {
  if(typeof password!=="string" || password.length<14 || password.length>128)
    throw new Error("Password must be 14 to 128 characters");
  const salt=randomBytes(16);
  return [salt.toString("hex"),scryptSync(password,salt,32,options).toString("hex")];
}

export class Store {
  constructor(path) {
    mkdirSync(dirname(path),{recursive:true,mode:0o700});
    this.db=new DatabaseSync(path,{timeout:3000});
    chmodSync(path,0o600);
    if(![0,1,2,3,4,5].includes(this.db.prepare("PRAGMA user_version").get().user_version)){
      this.db.close();throw new Error("Unsupported TeleCloud database version");
    }
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS users (name TEXT PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL, recovery TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS memberships (name TEXT NOT NULL REFERENCES users(name), company TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('read','write')), PRIMARY KEY(name,company));
      CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, name TEXT NOT NULL REFERENCES users(name), expires INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
      CREATE TABLE IF NOT EXISTS records (company TEXT NOT NULL, key TEXT NOT NULL, body TEXT NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY(company,key));
      CREATE TABLE IF NOT EXISTS activity (revision INTEGER PRIMARY KEY AUTOINCREMENT, company TEXT NOT NULL, actor TEXT NOT NULL, event TEXT NOT NULL, key TEXT NOT NULL, time INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS company_activity ON activity(company,revision);
      CREATE TABLE IF NOT EXISTS workflows (company TEXT NOT NULL, key TEXT NOT NULL, steps TEXT NOT NULL, interval_ms INTEGER NOT NULL, next_due INTEGER, updated_by TEXT NOT NULL, PRIMARY KEY(company,key));
      CREATE INDEX IF NOT EXISTS workflow_due ON workflows(next_due);
      CREATE TABLE IF NOT EXISTS workflow_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, company TEXT NOT NULL, key TEXT NOT NULL, actor TEXT NOT NULL, trigger TEXT NOT NULL, run_key TEXT NOT NULL, outcome TEXT NOT NULL, detail TEXT NOT NULL, time INTEGER NOT NULL, UNIQUE(company,key,run_key));
      CREATE INDEX IF NOT EXISTS company_runs ON workflow_runs(company,id);
      CREATE TABLE IF NOT EXISTS files (company TEXT NOT NULL, key TEXT NOT NULL, bytes BLOB NOT NULL, size INTEGER NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY(company,key));
      CREATE TABLE IF NOT EXISTS workspace_resume (
        name TEXT PRIMARY KEY, company TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('company','record','workflow')), key TEXT,
        FOREIGN KEY(name,company) REFERENCES memberships(name,company) ON DELETE CASCADE,
        CHECK((kind='company' AND key IS NULL) OR (kind<>'company' AND key IS NOT NULL))
      );
      `);
    this.transact(()=>{
      if(this.db.prepare("PRAGMA user_version").get().user_version<5){
        const oldSection=this.db.prepare("PRAGMA table_info(workspace_resume)").all().some(c=>c.name==="section")?"section":"NULL";
        this.db.exec(`CREATE TABLE workspace_resume_v5 (
          name TEXT PRIMARY KEY, company TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('company','record','workflow')), key TEXT,
          section TEXT CHECK(section IS NULL OR section IN (${[...workspaceSections].map(x=>"'"+x+"'").join(",")})),
          FOREIGN KEY(name,company) REFERENCES memberships(name,company) ON DELETE CASCADE,
          CHECK((kind='company' AND key IS NULL) OR (kind<>'company' AND key IS NOT NULL))
        ); INSERT INTO workspace_resume_v5 SELECT name,company,kind,key,${oldSection} FROM workspace_resume;
        DROP TABLE workspace_resume;
        ALTER TABLE workspace_resume_v5 RENAME TO workspace_resume;
        PRAGMA user_version=5;`);
      }
    });
  }
  transact(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try { const result=fn();this.db.exec("COMMIT");return result; }
    catch(e){this.db.exec("ROLLBACK");throw e;}
  }
  provision(name,company,role,password) {
    if(!validEmail(name) || !identityPattern.test(company) || !["read","write"].includes(role)) throw new Error("Invalid user/company/role");
    const [salt,hash]=accountPassword(password);
    const recovery=randomBytes(24).toString("base64url");
    this.transact(()=>{
      this.db.prepare("INSERT INTO users VALUES (?,?,?,?) ON CONFLICT(name) DO UPDATE SET salt=excluded.salt,hash=excluded.hash,recovery=excluded.recovery").run(name,salt,hash,hashSession(recovery));
      this.db.prepare("INSERT INTO memberships VALUES (?,?,?) ON CONFLICT(name,company) DO UPDATE SET role=excluded.role").run(name,company,role);
      this.db.prepare("DELETE FROM sessions WHERE name=?").run(name);
    });
    return recovery;
  }
  recover(email,code,password) {
    return this.transact(()=>{
      const row=this.db.prepare("SELECT recovery FROM users WHERE name=?").get(email);
      const expected=Buffer.from(row?.recovery??"0".repeat(64),"hex");
      const actual=Buffer.from(hashSession(code),"hex");
      if(!timingSafeEqual(expected,actual) || !row) return null;
      const [salt,hash]=accountPassword(password);
      const next=randomBytes(24).toString("base64url");
      this.db.prepare("UPDATE users SET salt=?,hash=?,recovery=? WHERE name=?").run(salt,hash,hashSession(next),email);
      this.db.prepare("DELETE FROM sessions WHERE name=?").run(email);
      return next;
    });
  }
  revoke(name,company) {
    if(!validEmail(name)||!identityPattern.test(company))throw new Error("Invalid account or company");
    return this.transact(()=>{
      const result=this.db.prepare("DELETE FROM memberships WHERE name=? AND company=?").run(name,company);
      this.db.prepare("DELETE FROM sessions WHERE name=?").run(name);
      // Removing the owner pauses any of their scheduled work in this company.
      this.db.prepare("UPDATE workflows SET interval_ms=0,next_due=NULL WHERE company=? AND updated_by=?").run(company,name);
      return result.changes>0;
    });
  }
  resume(name) {
    const item=this.db.prepare("SELECT company,kind,key,section FROM workspace_resume WHERE name=?").get(name);
    if(!item||!this.role(name,item.company))return null;
    const {company,kind,key,section}=item;
    const active=this.resumeExists(company,kind,key)?{company,kind,key}:{company,kind:"company",key:null};
    return section===null ? active : {...active,section};
  }
  resumeExists(company,kind,key) {
    if(kind==="company")return key===null;
    if(kind==="record")return !!this.db.prepare("SELECT 1 FROM records WHERE company=? AND key=?").get(company,key);
    if(kind==="workflow")return !!this.db.prepare("SELECT 1 FROM workflows WHERE company=? AND key=?").get(company,key);
    return false;
  }
  setResume(name,company,kind,key,section=null) {
    return this.transact(()=>{
      if(!this.role(name,company)||!this.resumeExists(company,kind,key))return false;
      this.db.prepare("INSERT INTO workspace_resume(name,company,kind,key,section) VALUES (?,?,?,?,?) ON CONFLICT(name) DO UPDATE SET company=excluded.company,kind=excluded.kind,key=excluded.key,section=excluded.section").run(name,company,kind,key,section);
      return true;
    });
  }
  lookup(name) {return this.db.prepare("SELECT salt,hash FROM users WHERE name=?").get(name);}
  memberships(name) {return this.db.prepare("SELECT company,role FROM memberships WHERE name=? ORDER BY company").all(name);}
  role(name,company) {return this.db.prepare("SELECT role FROM memberships WHERE name=? AND company=?").get(name,company)?.role;}
  session(name,now,expectedHash) {
    const id=randomBytes(32).toString("base64url");
    return this.transact(()=>{
      if(this.lookup(name)?.hash!==expectedHash)return null;
      this.db.prepare("DELETE FROM sessions WHERE expires<=?").run(now);
      this.db.prepare("DELETE FROM sessions WHERE hash IN (SELECT hash FROM sessions WHERE name=? ORDER BY expires DESC LIMIT -1 OFFSET 7)").run(name);
      this.db.prepare("INSERT INTO sessions VALUES (?,?,?)").run(hashSession(id),name,now+SESSION_MS);
      return id;
    });
  }
  who(id,now) {return id ? this.db.prepare("SELECT name FROM sessions WHERE hash=? AND expires>?").get(hashSession(id),now)?.name : null;}
  logout(id) {if(id)this.db.prepare("DELETE FROM sessions WHERE hash=?").run(hashSession(id));}
  get(company,key) {return this.db.prepare("SELECT key,body,revision FROM records WHERE company=? AND key=?").get(company,key);}
  list(company) {return this.db.prepare("SELECT key,revision FROM records WHERE company=? ORDER BY key").all(company);}
  latestActivity(company) {return this.db.prepare("SELECT COALESCE(MAX(revision),0) AS id FROM activity WHERE company=?").get(company).id;}
  activityAfter(company,tail,limit=101) {
    return this.db.prepare("SELECT revision,event,key,time FROM activity WHERE company=? AND revision>? ORDER BY revision LIMIT ?").all(company,tail,limit);
  }
  fileList(company) {
    const files=this.db.prepare("SELECT key,size,revision FROM files WHERE company=? ORDER BY key").all(company);
    const used=files.reduce((n,f)=>n+f.size,0);
    return {files,used,limit:MAX_COMPANY_BYTES,perFileLimit:MAX_FILE_BYTES};
  }
  file(company,key) {return this.db.prepare("SELECT key,bytes,revision FROM files WHERE company=? AND key=?").get(company,key);}
  fileChange(company,key,actor,pre,data) {
    return this.transact(()=>{
      const current=this.db.prepare("SELECT size,revision FROM files WHERE company=? AND key=?").get(company,key);
      if(pre==="new" ? !!current : !current || pre!==String(current.revision))return {error:412};
      if(data!==null){
        const totals=this.db.prepare("SELECT coalesce(sum(size),0) AS bytes, count(*) AS count FROM files WHERE company=?").get(company);
        if(data.length>MAX_FILE_BYTES || totals.bytes-(current?.size??0)+data.length>MAX_COMPANY_BYTES || (!current&&totals.count>=128))
          return {error:409};
      }
      const event=this.db.prepare("INSERT INTO activity(company,actor,event,key,time) VALUES (?,?,?,?,?)")
        .run(company,actor,data===null?"file-delete":"file-save",key,Date.now());
      if(data===null)this.db.prepare("DELETE FROM files WHERE company=? AND key=?").run(company,key);
      else this.db.prepare("INSERT INTO files VALUES (?,?,?,?,?) ON CONFLICT(company,key) DO UPDATE SET bytes=excluded.bytes,size=excluded.size,revision=excluded.revision")
        .run(company,key,data,data.length,event.lastInsertRowid);
      this.db.prepare("DELETE FROM activity WHERE revision IN (SELECT revision FROM activity WHERE company=? ORDER BY revision DESC LIMIT -1 OFFSET 1000)").run(company);
      return {key,revision:event.lastInsertRowid};
    });
  }
  history(company) {return this.db.prepare("SELECT revision,actor,event,key,time FROM activity WHERE company=? ORDER BY revision DESC LIMIT 25").all(company);}
  change(company,key,name,pre,body) {
    return this.transact(()=>{
      const current=this.get(company,key);
      if(pre==="new" ? !!current : !current || pre!==String(current.revision))return {error:412};
      return this.writeRecord(company,key,name,body);
    });
  }
  writeRecord(company,key,actor,body) {
    if(body!==null && !this.get(company,key) && this.db.prepare("SELECT COUNT(*) AS n FROM records WHERE company=?").get(company).n>=256)
      return {error:409};
    const newest=this.db.prepare("INSERT INTO activity(company,actor,event,key,time) VALUES (?,?,?,?,?)")
      .run(company,actor,body===null?"delete":"save",key,Date.now());
    if(body===null)this.db.prepare("DELETE FROM records WHERE company=? AND key=?").run(company,key);
    else this.db.prepare("INSERT INTO records VALUES (?,?,?,?) ON CONFLICT(company,key) DO UPDATE SET body=excluded.body,revision=excluded.revision")
      .run(company,key,body,newest.lastInsertRowid);
    this.db.prepare("DELETE FROM activity WHERE revision IN (SELECT revision FROM activity WHERE company=? ORDER BY revision DESC LIMIT -1 OFFSET 1000)").run(company);
    return {key,revision:newest.lastInsertRowid};
  }
  setWorkflow(company,key,name,config,now) {
    return this.transact(()=>{
      const existing=this.db.prepare("SELECT 1 FROM workflows WHERE company=? AND key=?").get(company,key);
      if(!existing && this.db.prepare("SELECT COUNT(*) AS n FROM workflows WHERE company=?").get(company).n>=32)return false;
      const interval=config.everyMinutes*60_000;
      this.db.prepare("INSERT INTO workflows VALUES (?,?,?,?,?,?) ON CONFLICT(company,key) DO UPDATE SET steps=excluded.steps,interval_ms=excluded.interval_ms,next_due=excluded.next_due,updated_by=excluded.updated_by")
        .run(company,key,JSON.stringify(config.steps),interval,interval?now+interval:null,name);
      return true;
    });
  }
  workflows(company) {
    return this.db.prepare("SELECT key,steps,interval_ms,next_due FROM workflows WHERE company=? ORDER BY key").all(company).map(row=>({
      key:row.key,steps:JSON.parse(row.steps),everyMinutes:row.interval_ms/60_000,nextRun:row.next_due
    }));
  }
  runs(company) {
    return this.db.prepare("SELECT id,key,actor,trigger,outcome,detail,time FROM workflow_runs WHERE company=? ORDER BY id DESC LIMIT 30").all(company);
  }
  run(company,key,actor,trigger,runKey,now) {
    return this.transact(()=>{
      const flow=this.db.prepare("SELECT * FROM workflows WHERE company=? AND key=?").get(company,key);
      if(!flow)return null;
      if(trigger==="scheduled"){
        if(flow.next_due===null || flow.next_due>now)return null;
        runKey="schedule:"+flow.next_due;
        // Skip missed intervals after a shutdown instead of running a backlog.
        this.db.prepare("UPDATE workflows SET next_due=? WHERE company=? AND key=?").run(now+flow.interval_ms,company,key);
      }else runKey="manual:"+runKey;
      const previous=this.db.prepare("SELECT id,outcome,detail FROM workflow_runs WHERE company=? AND key=? AND run_key=?").get(company,key,runKey);
      if(previous)return previous;
      let outcome="ok",detail="Workflow completed";
      if(trigger==="scheduled"&&this.role(flow.updated_by,company)!=="write"){
        outcome="failed";detail="Workflow owner no longer has write access";
      }else{
        this.db.exec("SAVEPOINT workflow_effects");
        try {
          for(const step of JSON.parse(flow.steps)){
            let value;
            if(step.action==="set")value=JSON.stringify(step.value);
            else if(step.action==="copy"){
              value=this.get(company,step.from)?.body;
              if(value===undefined)throw new Error("Source record is missing");
            }else throw new Error("Unsupported step");
            if(this.writeRecord(company,step.key,actor,value).error)throw new Error("Company record limit reached");
          }
          this.db.exec("RELEASE workflow_effects");
        }catch(error){
          this.db.exec("ROLLBACK TO workflow_effects; RELEASE workflow_effects");
          outcome="failed";
          detail=["Source record is missing","Company record limit reached"].includes(error.message)?error.message:"Workflow could not finish";
        }
      }
      const entry=this.db.prepare("INSERT INTO workflow_runs(company,key,actor,trigger,run_key,outcome,detail,time) VALUES (?,?,?,?,?,?,?,?)")
        .run(company,key,actor,trigger,runKey,outcome,detail,now);
      this.db.prepare("DELETE FROM workflow_runs WHERE id IN (SELECT id FROM workflow_runs WHERE company=? ORDER BY id DESC LIMIT -1 OFFSET 1000)").run(company);
      return {id:entry.lastInsertRowid,outcome,detail};
    });
  }
  tick(now) {
    const due=this.db.prepare("SELECT company,key,updated_by FROM workflows WHERE next_due<=? ORDER BY next_due LIMIT 12").all(now);
    return due.map(row=>this.run(row.company,row.key,row.updated_by,"scheduled",null,now)).filter(Boolean);
  }
  close(){this.db.close();}
}

export async function checkPassword(password,row) {
  const {scrypt}=await import("node:crypto");
  const salt=row?Buffer.from(row.salt,"hex"):fakeSalt;
  const expected=row?Buffer.from(row.hash,"hex"):Buffer.alloc(32);
  const actual=await new Promise((resolve,reject)=>scrypt(password,salt,32,options,(err,value)=>err?reject(err):resolve(value)));
  const equal=timingSafeEqual(expected,actual);
  return Boolean(row && equal);
}

// Android app sandboxes may deny hard links even inside an app-owned directory.
export function publishSnapshot(temporary,destination,link=linkSync) {
  try { link(temporary,destination);return; }
  catch(error) {
    if(!["EACCES","EPERM","ENOTSUP","EOPNOTSUPP"].includes(error.code))throw error;
  }
  const folder=lstatSync(dirname(destination));
  if(!folder.isDirectory()||(folder.mode&0o022)!==0||
     (typeof process.getuid==="function"&&folder.uid!==process.getuid()))
    throw new Error("Publishing a snapshot without hard links needs an operator-owned directory");
  // Competing operators cannot reserve an existing path. Readers may briefly see an
  // empty reservation, which is never treated as a valid database.
  const fd=openSync(destination,"wx",0o600);
  const claim=fstatSync(fd);
  function stillReserved(){
    const current=lstatSync(destination,{throwIfNoEntry:false});
    return current?.isFile()&&current.dev===claim.dev&&current.ino===claim.ino&&current.size===0;
  }
  try {
    if(!stillReserved())throw new Error("Snapshot reservation changed");
    renameSync(temporary,destination);
  } catch(error){
    if(stillReserved())unlinkSync(destination);
    throw error;
  } finally {closeSync(fd);}
}

export async function checkedCopy(from,destination,clearSessions=false) {
  if(existsSync(destination))throw new Error("Destination already exists");
  mkdirSync(dirname(destination),{recursive:true,mode:0o700});
  const temp=destination+"."+randomBytes(6).toString("hex")+".tmp";
  const source=new DatabaseSync(from,{readOnly:true});
  try {
    if(![1,2,3,4,5].includes(source.prepare("PRAGMA user_version").get().user_version) ||
       !source.prepare("SELECT name FROM sqlite_master WHERE name='records' AND type='table'").get())throw new Error("Unknown database format");
    await backup(source,temp);
    chmodSync(temp,0o600);
    const inspected=new DatabaseSync(temp);
    try {
      if(inspected.prepare("PRAGMA quick_check").get().quick_check!=="ok")throw new Error("Database integrity check failed");
      if(clearSessions)inspected.exec("DELETE FROM sessions");
      inspected.exec("PRAGMA journal_mode=DELETE");
    } finally {inspected.close();}
    if(existsSync(destination))throw new Error("Destination already exists");
    publishSnapshot(temp,destination);
  } finally {
    source.close();
    if(existsSync(temp))unlinkSync(temp);
  }
}
