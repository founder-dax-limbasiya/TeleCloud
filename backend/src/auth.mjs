export const projectPattern = /^[a-z][a-z0-9-]{1,47}$/;
export const MAX_SESSION_SECONDS = 30 * 24 * 60 * 60;
const rootPattern = /^[a-f0-9]{64}$/i;
const tokenPattern = /^v1\.(r|w)\.([1-9][0-9]{0,11})\.([a-f0-9]{64})$/;
const utf8 = new TextEncoder();

export function validRoot(root) { return typeof root === "string" && rootPattern.test(root); }
function unhex(hex) { return Uint8Array.from(hex.match(/../g), b => parseInt(b, 16)); }
function hex(bytes) { return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,"0")).join(""); }
function payload(project, role, expires) { return utf8.encode("telecloud:v1:" + project + ":" + role + ":" + expires); }
function cryptoKey(root, usage) {
  return crypto.subtle.importKey("raw",unhex(root),{name:"HMAC",hash:"SHA-256"},false,[usage]);
}
export async function issue(root, project, role, ttl, now = Math.floor(Date.now()/1000)) {
  if (!validRoot(root) || !projectPattern.test(project) || !["r","w"].includes(role) ||
      !Number.isSafeInteger(ttl) || ttl < 1 || ttl > MAX_SESSION_SECONDS) throw new Error("Invalid issuer arguments");
  const expires=now+ttl;
  const digest=await crypto.subtle.sign("HMAC",await cryptoKey(root,"sign"),payload(project,role,expires));
  return "v1."+role+"."+expires+"."+hex(digest);
}
export async function authorize(root, project, header, write, now = Math.floor(Date.now()/1000)) {
  if (!validRoot(root) || typeof header !== "string" || header.length > 96 || !header.startsWith("Bearer ")) return null;
  const parsed=tokenPattern.exec(header.slice(7));
  if (!parsed) return null;
  const [,role,expiry,signature]=parsed;
  const expires=Number(expiry);
  if (expires<=now || expires>now+MAX_SESSION_SECONDS || (write && role!=="w")) return null;
  const ok=await crypto.subtle.verify("HMAC",await cryptoKey(root,"verify"),unhex(signature),payload(project,role,expires));
  return ok ? {role,expires} : null;
}
