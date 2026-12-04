import { lstat, mkdir, readdir, realpath, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { checkedCopy } from "./store.mjs";

const snapshotName = /^telecloud-\d{4}-\d{2}-\d{2}\.sqlite$/;

export async function dailySnapshot(database, directory, keep = 7, now = new Date()) {
  if (!Number.isInteger(keep) || keep < 2 || keep > 90) throw new Error("Keep must be 2 to 90 snapshots");
  const name = "telecloud-" + now.toISOString().slice(0, 10) + ".sqlite";
  await mkdir(directory, {mode: 0o700, recursive: true});
  const folder = await lstat(directory);
  if (!folder.isDirectory() || (folder.mode & 0o077) !== 0 ||
      (typeof process.getuid === "function" && folder.uid !== process.getuid()))
    throw new Error("Snapshots need a private directory owned by the operator");
  const root = await realpath(directory);
  if (dirname(await realpath(database)) === root)
    throw new Error("Snapshots must be in a separate directory from the live database");
  const destination = join(root, name);
  const current = await lstat(destination).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (current) {
    if (!current.isFile() || current.size === 0 || (current.mode & 0o077) !== 0)
      throw new Error("Snapshot already exists but is not a private regular file");
    return {created: false, name, pruned: 0};
  }
  await checkedCopy(database, destination);
  const older = (await readdir(root, {withFileTypes: true}))
    .filter(entry => entry.isFile() && snapshotName.test(entry.name) && entry.name < name)
    .map(entry => entry.name).sort().reverse().slice(keep - 1);
  let pruned = 0;
  for (const stale of older) {
    try {
      await unlink(join(root, stale));
      pruned++;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return {created: true, name, pruned};
}
