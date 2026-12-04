import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp, readdir, rm, symlink, writeFile, lstat} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Store, checkedCopy} from "../store.mjs";
import {dailySnapshot} from "../snapshots.mjs";

test("daily backups protect the live database and restore the newest known-good copy", async () => {
  const home = await mkdtemp(join(tmpdir(), "telecloud-snapshots-"));
  const source = join(home,"live.sqlite");
  const folder = join(home,"snapshots");
  const actor = "owner@example.test";
  const db = new Store(source);
  const take = day => dailySnapshot(source, folder, 2, new Date("2026-02-0" + day + "T01:00:00Z"));
  try {
    db.provision(actor, "studio", "write", "a synthetic password");
    db.change("studio", "probe", actor, "new", '{"day":1}');
    assert.equal((await take(1)).created,true);
    assert.equal((await take(1)).created,false);
    const latest = db.get("studio","probe");
    db.change("studio","probe",actor,String(latest.revision),'{"day":2}');
    await take(2);
    await writeFile(join(folder,"do-not-touch.txt"),"untouched");
    await symlink(source,join(folder,"telecloud-2026-01-01.sqlite"));
    const third = await take(3);
    assert.equal(third.pruned,1);
    assert.deepEqual((await readdir(folder)).sort(),[
      "do-not-touch.txt","telecloud-2026-01-01.sqlite",
      "telecloud-2026-02-02.sqlite","telecloud-2026-02-03.sqlite"
    ]);
    assert.equal((await lstat(join(folder,third.name))).mode & 0o077,0);
    await assert.rejects(dailySnapshot(source,home),/separate directory/);
    const invalid = join(home,"invalid.sqlite");
    await writeFile(invalid,"not a database");
    await assert.rejects(dailySnapshot(invalid,folder,2,new Date("2026-02-04")));
    assert.deepEqual((await readdir(folder)).filter(x=>x.includes("2026-02")).sort(),[
      "telecloud-2026-02-02.sqlite","telecloud-2026-02-03.sqlite"
    ]);
    const restored = join(home,"restored.sqlite");
    await checkedCopy(join(folder,third.name),restored,true);
    const recovered = new Store(restored);
    try { assert.equal(recovered.get("studio","probe").body,'{"day":2}'); }
    finally { recovered.close(); }
  } finally { db.close(); await rm(home,{recursive:true,force:true}); }
});
