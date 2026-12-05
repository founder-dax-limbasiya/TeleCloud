// A portable encrypted copy of Swayam's verified SQLite snapshot.
import { spawnSync } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream, constants } from "node:fs";
import { lstat, mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { checkedCopy, publishSnapshot } from "./store.mjs";

const magic=Buffer.from("SWYMBOX1");
const ivSize=12, tagSize=16, headerSize=magic.length+ivSize;
const maxSize=32*1024**3;
const cwd=fileURLToPath(new URL(".",import.meta.url));
const usage="Usage: node vault.mjs seal PROFILE NEW_ARCHIVE | recover NEW_PROFILE ARCHIVE (32-byte hex backup key on stdin)";

async function readKey(){
  if(process.stdin.isTTY)throw new Error("Supply the backup key privately on standard input");
  const chunks=[];
  let length=0;
  for await(const chunk of process.stdin){
    length+=chunk.length;
    if(length>66)throw new Error("Backup key must be 64 hexadecimal characters");
    chunks.push(chunk);
  }
  const input=Buffer.concat(chunks);
  try{
    const key=input.toString("ascii").replace(/\r?\n$/,"");
    if(!/^[0-9a-fA-F]{64}$/.test(key)||input.some(byte=>byte>127))
      throw new Error("Backup key must be 64 hexadecimal characters");
    return Buffer.from(key,"hex");
  }finally{input.fill(0);for(const chunk of chunks)chunk.fill(0);}
}

async function privateDir(dir){
  const st=await lstat(dir);
  if(!st.isDirectory()||(st.mode&0o077)!==0||
      (typeof process.getuid==="function"&&st.uid!==process.getuid()))
    throw new Error("Use a private, operator-owned directory");
}

async function readRange(file,length,start){
  const out=Buffer.alloc(length);
  let i=0;
  while(i<length){
    const {bytesRead}=await file.read(out,i,length-i,start+i);
    if(!bytesRead)throw new Error("Archive ended unexpectedly");
    i+=bytesRead;
  }
  return out;
}

async function seal(profile,archive,key){
  await privateDir(profile);
  await privateDir(dirname(archive));
  const database=join(profile,"swayam.sqlite");
  const info=await lstat(database);
  if(!info.isFile()||(info.mode&0o077)!==0||info.size>maxSize)
    throw new Error("Choose a private Swayam profile with a database of at most 32 GiB");
  const scratch=await mkdtemp(join(profile,".snapshot-"));
  let output;
  try{
    const snapshot=join(scratch,"source.sqlite");
    await checkedCopy(database,snapshot,true);
    if((await lstat(snapshot)).size>maxSize)throw new Error("Snapshot exceeds 32 GiB");
    const iv=randomBytes(ivSize);
    const header=Buffer.concat([magic,iv]);
    const cipher=createCipheriv("aes-256-gcm",key,iv,{authTagLength:tagSize});
    cipher.setAAD(header);
    output=await mkdtemp(join(dirname(archive),".archive-"));
    const boxed=join(output,"backup");
    await writeFile(boxed,header,{flag:"wx",mode:0o600});
    await pipeline(createReadStream(snapshot),cipher,createWriteStream(boxed,{flags:"r+",start:headerSize}));
    const file=await open(boxed,"a");
    try{
      await file.writeFile(cipher.getAuthTag());
      await file.sync();
    }finally{await file.close();}
    publishSnapshot(boxed,archive);
  }finally{
    await rm(scratch,{recursive:true,force:true});
    if(output)await rm(output,{recursive:true,force:true});
  }
}

async function recover(profile,archive,key){
  await privateDir(dirname(profile));
  // Reject symlinks and other non-regular inputs before opening; open once so validation and
  // decryption observe the same file even if the enclosing directory entry is replaced.
  if(!(await lstat(archive)).isFile())throw new Error("Choose a regular archive file");
  const file=await open(archive,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  let scratch;
  try{
    const st=await file.stat();
    if(!st.isFile()||st.size<=headerSize+tagSize||st.size>maxSize+headerSize+tagSize)
      throw new Error("Invalid archive size");
    const header=await readRange(file,headerSize,0);
    if(!header.subarray(0,magic.length).equals(magic))throw new Error("Unknown encrypted archive format");
    const tag=await readRange(file,tagSize,st.size-tagSize);
    const decipher=createDecipheriv("aes-256-gcm",key,header.subarray(magic.length),{authTagLength:tagSize});
    decipher.setAAD(header);
    decipher.setAuthTag(tag);
    scratch=await mkdtemp(join(dirname(profile),".restore-"));
    const snapshot=join(scratch,"source.sqlite");
    try{
      await pipeline(file.createReadStream({start:headerSize,end:st.size-tagSize-1}),
        decipher,createWriteStream(snapshot,{flags:"wx",mode:0o600}));
    }catch(error){
      if(/authenticat/i.test(error.message))throw new Error("Backup key is incorrect or the archive was damaged");
      throw error;
    }
    const result=spawnSync(process.execPath,["host.mjs","recover",profile,snapshot],{
      cwd,stdio:["ignore","pipe","pipe"],encoding:"utf8",timeout:120000,
    });
    if(result.error)throw result.error;
    if(result.status!==0)throw new Error(result.stderr.trim()||"Recovery did not complete");
    process.stdout.write(result.stdout);
  }finally{
    await file.close();
    if(scratch)await rm(scratch,{recursive:true,force:true});
  }
}

process.umask(0o077);
let key;
try{
  const [action,dir,path,...extra]=process.argv.slice(2);
  if(!["seal","recover"].includes(action)||!dir||!path||extra.length)throw new Error(usage);
  key=await readKey();
  if(action==="seal"){await seal(resolve(dir),resolve(path),key);console.log("Verified encrypted backup saved.");}
  else await recover(resolve(dir),resolve(path),key);
}catch(e){console.error(e.message);process.exitCode=1;}
finally{key?.fill(0);}
