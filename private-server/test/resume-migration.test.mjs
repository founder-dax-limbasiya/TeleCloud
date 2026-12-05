import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store,checkedCopy } from "../store.mjs";

test("existing version 4 backup moves forward without losing saved work or resume state",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"swayam-v4-"));
  const source=join(dir,"version4.sqlite"),dest=join(dir,"version5.sqlite");
  const account="migrate@example.test",company="studio";
  let store;
  try{
    store=new Store(source);store.provision(account,company,"write","synthetic-migration-password");
    assert.ok(store.change(company,"existing",account,"new",'{"saved":true}').revision);
    store.close();store=null;
    const old=new DatabaseSync(source);
    try{old.exec(`DROP TABLE workspace_resume; CREATE TABLE workspace_resume(
      name TEXT PRIMARY KEY, company TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('company','record','workflow')), key TEXT,
      section TEXT CHECK(section IS NULL OR section IN ('overview','database','files','automations','access','integrations')),
      FOREIGN KEY(name,company) REFERENCES memberships(name,company) ON DELETE CASCADE,
      CHECK((kind='company' AND key IS NULL) OR (kind<>'company' AND key IS NOT NULL))
    ); INSERT INTO workspace_resume VALUES('migrate@example.test','studio','record','existing','database');
    PRAGMA user_version=4;`);}finally{old.close();}
    await checkedCopy(source,dest,true);
    store=new Store(dest);
    assert.equal(store.db.prepare("PRAGMA user_version").get().user_version,5);
    assert.deepEqual(store.resume(account),{company,kind:"record",key:"existing",section:"database"});
    assert.deepEqual(JSON.parse(store.get(company,"existing").body),{saved:true});
    assert.equal(store.setResume(account,company,"company",null,"ai-training"),true);
    assert.equal(store.resume(account).section,"ai-training");
    assert.equal(store.revoke(account,company),true);
    assert.equal(store.resume(account),null);
  }finally{store?.close();await rm(dir,{recursive:true,force:true});}
});
