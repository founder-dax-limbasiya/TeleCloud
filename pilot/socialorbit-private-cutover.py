"""Synthetic, loopback-only SocialOrbit host switch. Never use this fixture as public ingress."""
import base64
import contextlib
import http.client
import http.cookiejar
import http.server
import json
import os
import socket
import sqlite3
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

PATHS={("/", "GET"), ("/welcome","GET"), ("/api/register","POST"), ("/api/login","POST"),
       ("/api/me","GET"), ("/api/workspace","GET"), ("/api/workspace","PUT"),
       ("/api/media","POST"), ("/api/media/download","GET"), ("/api/postiz/submit","POST")}
PHOTO=base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=")
PW="fixture-only-strong-password"
LIMIT=1024*1024

class Gate:
    def __init__(self):
        self.cv=threading.Condition()
        self.active=0
        self.target=None

    def route(self,port):
        with self.cv:
            self.target=port
            if port is None and not self.cv.wait_for(lambda:self.active==0,timeout=10):
                raise RuntimeError("Could not drain staging traffic")

    @contextlib.contextmanager
    def request(self):
        with self.cv:
            port=self.target
            if port is not None:
                self.active+=1
        try:
            yield port
        finally:
            if port is not None:
                with self.cv:
                    self.active-=1
                    self.cv.notify_all()

class Relay(http.server.BaseHTTPRequestHandler):
    def log_message(self,*args): pass

    def send_body(self,code,body,headers=()):
        self.send_response(code)
        self.send_header("Cache-Control","no-store")
        self.send_header("Content-Length",str(len(body)))
        for k,v in headers:
            self.send_header(k,v)
        self.end_headers()
        self.wfile.write(body)

    def dispatch(self):
        url=urllib.parse.urlsplit(self.path)
        if url.netloc or url.scheme or (url.path,self.command) not in PATHS:
            return self.send_body(404,b"not found")
        if self.headers.get_all("Host")!=[self.server.authority]:
            return self.send_body(421,b"wrong host")
        if self.headers.get_all("Transfer-Encoding"):
            return self.send_body(400,b"unsupported framing")
        headers={}
        cookies=self.headers.get_all("Cookie",[])
        if len(cookies)>1:
            return self.send_body(400,b"ambiguous cookie")
        if cookies:
            headers["Cookie"]=cookies[0]
        data=None
        if self.command!="GET":
            if self.headers.get_all("Origin")!=["https://"+self.server.authority]:
                return self.send_body(403,b"wrong origin")
            if self.headers.get_all("X-Orbit-Request")!=["1"]:
                return self.send_body(403,b"missing request confirmation")
            length=self.headers.get_all("Content-Length",[])
            if len(length)!=1 or not length[0].isascii() or not length[0].isdigit() or len(length[0])>8:
                return self.send_body(400,b"invalid request size")
            n=int(length[0])
            if n>LIMIT:
                return self.send_body(413,b"request too big")
            self.connection.settimeout(5)
            data=self.rfile.read(n)
            if len(data)!=n:
                return self.send_body(400,b"incomplete request")
            headers.update({"Content-Type":"application/json","X-Orbit-Request":"1"})
        with self.server.gate.request() as port:
            if port is None:
                self.send_response(503)
                self.send_header("Retry-After","2")
                self.send_header("Content-Length","0")
                self.end_headers()
                return
            local=f"127.0.0.1:{port}"
            headers["Host"]=local
            if data is not None:
                headers["Origin"]="http://"+local
            conn=http.client.HTTPConnection("127.0.0.1",port,timeout=5)
            try:
                conn.request(self.command,self.path,body=data,headers=headers)
                r=conn.getresponse()
                status=r.status
                body=r.read(LIMIT+1)
                if len(body)>LIMIT:
                    return self.send_body(502,b"response too large")
                response=[(n,v) for n,v in r.getheaders() if n.lower() in
                          {"content-type","content-security-policy","x-content-type-options","content-disposition"}]
                for n,value in r.getheaders():
                    if n.lower()=="set-cookie":
                        if not any(p.strip().lower()=="secure" for p in value.split(";")):
                            value+="; Secure"
                        response.append((n,value))
            except (OSError,http.client.HTTPException):
                return self.send_body(502,b"staging backend unavailable")
            finally:
                conn.close()
            self.send_body(status,body,response)

    do_GET=dispatch
    do_POST=dispatch
    do_PUT=dispatch

@contextlib.contextmanager
def gateway(cert,key):
    with http.server.ThreadingHTTPServer(("127.0.0.1",0),Relay) as server:
        server.authority=f"localhost:{server.server_port}"
        server.gate=Gate()
        tls=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.minimum_version=ssl.TLSVersion.TLSv1_2
        tls.load_cert_chain(cert,key)
        server.socket=tls.wrap_socket(server.socket,server_side=True)
        thread=threading.Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            yield "https://"+server.authority,server.gate
        finally:
            server.shutdown()
            thread.join(5)

class Client:
    def __init__(self,origin,cert):
        self.origin=origin
        self.cookies=http.cookiejar.CookieJar()
        self.opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),
            urllib.request.HTTPCookieProcessor(self.cookies),
            urllib.request.HTTPSHandler(context=ssl.create_default_context(cafile=cert)))
    def call(self,method,path,body=None,status=200,origin=None):
        data=None if body is None else json.dumps(body).encode()
        req=urllib.request.Request(self.origin+path,method=method,data=data,
            headers={"Origin":origin or self.origin,"Content-Type":"application/json","X-Orbit-Request":"1"})
        try:
            with self.opener.open(req,timeout=6) as res:
                result,kind,raw=res.status,res.headers.get("Content-Type",""),res.read()
        except urllib.error.HTTPError as res:
            result,kind,raw=res.code,res.headers.get("Content-Type",""),res.read()
        assert result==status,(method,path,status,result,raw[:200])
        return json.loads(raw) if "application/json" in kind else raw
    def auth(self,mode,email):
        assert self.call("POST","/api/"+mode,{"email":email,"password":PW})["email"]==email
        assert any(cookie.secure for cookie in self.cookies)

def port():
    with socket.socket() as s:
        s.bind(("127.0.0.1",0))
        return s.getsockname()[1]

def local_env(home):
    return {"PATH":os.environ["PATH"],"HOME":str(home),"LANG":"C.UTF-8","PYTHONDONTWRITEBYTECODE":"1"}

@contextlib.contextmanager
def app(source,data,home):
    n=port()
    env=local_env(home)
    cmd=[sys.executable,"swayam_runtime.py","serve","--data-dir",str(data),"--port",str(n)]
    probe=urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with tempfile.TemporaryFile() as log:
        proc=subprocess.Popen(cmd,cwd=source,env=env,stdout=log,stderr=log)
        try:
            for _ in range(80):
                if proc.poll() is not None:
                    break
                try:
                    with probe.open(f"http://127.0.0.1:{n}/api/health",timeout=1) as r:
                        if json.load(r).get("databaseReady") is True:
                            break
                except OSError:
                    time.sleep(.1)
            else:
                raise RuntimeError("Private SocialOrbit host did not become ready")
            if proc.poll() is not None:
                log.seek(0)
                raise RuntimeError(log.read().decode(errors="replace"))
            yield n
        finally:
            proc.terminate()
            try:
                proc.wait(5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()

def cold_copy(before,after,*,revoke):
    assert not after.exists()
    with contextlib.closing(sqlite3.connect(before.as_uri()+"?mode=ro",uri=True)) as src, \
         contextlib.closing(sqlite3.connect(after)) as dst:
        assert src.execute("PRAGMA quick_check").fetchone()[0]=="ok"
        src.backup(dst)
        if revoke:
            dst.execute("DELETE FROM sessions")
        dst.commit()
        assert dst.execute("PRAGMA quick_check").fetchone()[0]=="ok"

def main():
    source=Path(sys.argv[1]).resolve()
    if not (source/"swayam_runtime.py").is_file():
        raise SystemExit("Usage: socialorbit-private-cutover.py EXTRACTED_SOCIALORBIT_SOURCE")
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="swayam-cutover-") as name:
        root=Path(name)
        a,b,c,home_a,home_b=(root/n for n in ("primary","replacement","recovery","primary-owner","replacement-owner"))
        for p in (a,b,c,home_a,home_b):p.mkdir(mode=0o700)
        subprocess.run([sys.executable,"swayam_runtime.py","init","--data-dir",str(a)],cwd=source,env=local_env(home_a),timeout=20,check=True,stdout=subprocess.DEVNULL)
        cert,key=root/"localhost.pem",root/"localhost.key"
        subprocess.run(["openssl","req","-x509","-newkey","rsa:2048","-nodes","-days","2","-sha256","-keyout",str(key),"-out",str(cert),
                        "-subj","/CN=localhost","-addext","subjectAltName=DNS:localhost"],timeout=12,check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        old_email,new_email="old@example.test","new@example.test"
        with gateway(cert,key) as (url,gate):
            old=Client(url,cert)
            with app(source,a,home_a) as primary:
                gate.route(primary)
                old.auth("register",old_email)
                mid=old.call("POST","/api/media",{"name":"thumb.png","mime":"image/png","base64":base64.b64encode(PHOTO).decode()},status=201)["id"]
                draft={"id":"cutover-draft","title":"Keep me","body":"Synthetic migrated draft","accounts":[],"status":"draft","updatedAt":"2026-12-04T12:00:00Z","media":[mid]}
                new_state={"revision":0,"state":{"accounts":[],"posts":[draft]}}
                old.call("PUT","/api/workspace",new_state,origin="https://untrusted.test",status=403)
                old.call("PUT","/api/workspace",new_state)
                gate.route(None)
                old.call("GET","/api/me",status=503)
            cold_copy(a/"workspace.db",b/"workspace.db",revoke=False)
            old_pid_unavailable=False
            try:
                with socket.create_connection(("127.0.0.1",primary),timeout=1):pass
            except OSError:old_pid_unavailable=True
            assert old_pid_unavailable
            with app(source,b,home_b) as replacement:
                assert replacement!=primary
                gate.route(replacement)
                assert old.call("GET","/api/me")["email"]==old_email
                kept=old.call("GET","/api/workspace")
                assert len(kept["state"]["posts"])==1 and kept["state"]["posts"][0]["id"]==draft["id"]
                assert old.call("GET","/api/media/download?id="+mid)==PHOTO
                new=Client(url,cert)
                new.auth("register",new_email)
                assert new.call("GET","/api/workspace")["state"]["posts"]==[]
                new.call("GET","/api/media/download?id="+mid,status=404)
                new_edits={"revision":0,"state":{"accounts":[],"posts":[{**draft,"id":"new-account-draft","media":[]}]}}
                assert new.call("PUT","/api/workspace",new_edits)["revision"]==1
                assert old.call("GET","/api/workspace")==kept
                new.call("POST","/api/postiz/submit",{},status=403)
                gate.route(None)
            cold_copy(b/"workspace.db",c/"workspace.db",revoke=True)
            with app(source,c,home_b) as recovery:
                gate.route(recovery)
                old.call("GET","/api/me",status=401)
                new.call("GET","/api/me",status=401)
                old.auth("login",old_email)
                new.auth("login",new_email)
                assert old.call("GET","/api/workspace")==kept
                assert new.call("GET","/api/workspace")["state"]["posts"][0]["id"]=="new-account-draft"
                gate.route(None)
    print("PASS: same HTTPS address, existing session and draft/media preserved during planned switch, new signup and tenant isolation verified; emergency recovery revoked sessions and kept both drafts. No Telegram or provider services were used.")
if __name__=="__main__":
    main()
