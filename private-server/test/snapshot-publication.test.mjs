import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,chmodSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {publishSnapshot} from "../store.mjs";

test("hard-link restricted hosts publish a complete private snapshot without overwriting",()=>{
  const folder=mkdtempSync(join(tmpdir(),"swayam-publish-"));
  const pending=join(folder,"pending.sqlite"),destination=join(folder,"snapshot.sqlite");
  const deny=()=>{throw Object.assign(new Error("Hard links unavailable"),{code:"EACCES"});};
  try{
    writeFileSync(pending,"complete snapshot",{mode:0o600});
    publishSnapshot(pending,destination,deny);
    assert.equal(readFileSync(destination,"utf8"),"complete snapshot");
    assert.equal(existsSync(pending),false);
    writeFileSync(pending,"second snapshot");
    assert.throws(()=>publishSnapshot(pending,destination,deny),{code:"EEXIST"});
    assert.equal(readFileSync(destination,"utf8"),"complete snapshot");
    chmodSync(folder,0o777);
    assert.throws(()=>publishSnapshot(pending,join(folder,"unsafe.sqlite"),deny),/operator-owned directory/);
    assert.equal(existsSync(join(folder,"unsafe.sqlite")),false);
  } finally {rmSync(folder,{recursive:true,force:true});}
});
