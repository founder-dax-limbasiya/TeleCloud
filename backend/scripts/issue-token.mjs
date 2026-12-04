import { issue } from "../src/auth.mjs";
const [project, permission="read", ttl="3600"]=process.argv.slice(2);
const role={read:"r",write:"w"}[permission];
try {
  const token=await issue(process.env.TELECLOUD_ROOT_KEY,project??"",role,Number(ttl));
  process.stdout.write(token+"\n");
} catch {
  process.stderr.write("Set TELECLOUD_ROOT_KEY in the environment. Usage: node scripts/issue-token.mjs PROJECT read|write TTL_SECONDS\n");
  process.exitCode=1;
}
