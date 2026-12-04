import base64, contextlib, http.cookiejar, json, os, socket, ssl, subprocess, sys, tempfile, time, urllib.error, urllib.request
from pathlib import Path

orbit, swayam = map(lambda arg: Path(arg).resolve(), sys.argv[1:3])
password = "staging-test-passphrase-only"
owner = {"email":"owner@example.test","password":password}
outsider = {"email":"outsider@example.test","password":password}
photo = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=")

def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        return sock.getsockname()[1]

class Session:
    def __init__(self, base, cert=None):
        self.base = base
        proxy = urllib.request.ProxyHandler({})
        cookie = urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
        args = [proxy,cookie]
        if cert:
            args.append(urllib.request.HTTPSHandler(context=ssl.create_default_context(cafile=cert)))
        self.client = urllib.request.build_opener(*args)
    def call(self, method, path, data=None, required=200, **extra):
        heads = {"Origin":self.base,"X-Orbit-Request":"1",**extra}
        if data is not None:
            if isinstance(data,bytes): heads["Content-Type"]="application/octet-stream"
            else: heads["Content-Type"]="application/json"; data=json.dumps(data).encode()
        req=urllib.request.Request(self.base+path,data=data,headers=heads,method=method)
        try:
            with self.client.open(req,timeout=4) as res:
                code, body, hdr = res.status,res.read(),res.headers
        except urllib.error.HTTPError as err:
            code, body, hdr=err.code,err.read(),err.headers
        assert code==required, (method,path,required,code,body[:500])
        return json.loads(body) if "application/json" in hdr.get("Content-Type","") else body

@contextlib.contextmanager
def server(command,cwd,env,check):
    with tempfile.TemporaryFile() as log:
        p=subprocess.Popen(command,cwd=cwd,env=env,stdout=log,stderr=log)
        try:
            for i in range(80):
                try: check(); break
                except OSError: pass
                if p.poll() is not None: break
                time.sleep(.07)
            if p.poll() is not None or i==79:
                log.seek(0); raise RuntimeError(log.read().decode(errors="replace"))
            yield
        finally:
            p.terminate()
            try: p.wait(6)
            except subprocess.TimeoutExpired: p.kill();p.wait()

with tempfile.TemporaryDirectory() as root:
    root=Path(root)
    op=[sys.executable,"swayam_runtime.py"]
    data=root/"orbit"; data.mkdir(mode=0o700)
    subprocess.run([*op,"init","--data-dir",str(data)],cwd=orbit,check=True,stdout=subprocess.DEVNULL)
    orbit_port=port(); local=f"http://127.0.0.1:{orbit_port}"
    commands=[*op,"serve","--data-dir",str(data),"--port",str(orbit_port)]
    with server(commands,orbit,os.environ,lambda:Session(local).call("GET","/api/health")):
        session=Session(local); session.call("POST","/api/register",owner)
        uploaded=session.call("POST","/api/media",{"name":"thumbnail.png","mime":"image/png","base64":base64.b64encode(photo).decode()},required=201)
        draft={"id":"pilot-draft","title":"Swayam staging rehearsal","body":"Synthetic caption from the SocialOrbit app.","accounts":[],"status":"draft","updatedAt":"2026-12-04T12:00:00Z","media":[uploaded["id"]]}
        saved=session.call("PUT","/api/workspace",{"revision":0,"state":{"accounts":[],"posts":[draft]}})
        assert saved["revision"]==1 and saved["state"]["posts"][0]["title"]==draft["title"]
        session.call("POST","/api/postiz/submit",{},required=403)
    with server(commands,orbit,os.environ,lambda:Session(local).call("GET","/api/health")):
        second=Session(local);second.call("POST","/api/login",owner)
        actual=second.call("GET","/api/workspace")["state"]["posts"][0]
        blob=second.call("GET","/api/media/download?id="+actual["media"][0])
        assert blob==photo and actual["status"]=="draft"
    print("SocialOrbit: real HTTP API saved draft and media; both persisted after the app process restarted.",flush=True)

    certdir=root/"tls"
    subprocess.run(["sh","scripts/local-certificate.sh",str(certdir)],cwd=swayam,check=True,stdout=subprocess.DEVNULL)
    db=root/"swayam.sqlite"; host_port=port(); origin=f"https://localhost:{host_port}"
    env={**os.environ,"TC_DB":str(db),"TC_PORT":str(host_port),"TC_ORIGIN":origin,
         "TC_KEY":str(certdir/"key.pem"),"TC_CERT":str(certdir/"cert.pem")}
    def ctl(*args, stdin=None):
        return subprocess.run(["node","operator.mjs",*args],input=stdin,cwd=swayam,env=env,check=True,stdout=subprocess.DEVNULL)
    ctl("add-user",owner["email"],"socialorbit","write",stdin=(password+"\n").encode())
    ctl("add-user",outsider["email"],"other","write",stdin=(password+"\n").encode())
    def sclient():
        return Session(origin,str(certdir/"cert.pem"))
    def ready():
        return sclient().call("GET","/health")
    snap=root/"snapshot.sqlite"; restored=root/"restored.sqlite"
    draft_path="/api/companies/socialorbit/records/pilot-draft"
    file_path="/api/companies/socialorbit/files/thumbnail.png"
    selected={**actual,"media":["thumbnail.png"]}
    with server(["node","server.mjs"],swayam,env,ready):
        client=sclient();client.call("POST","/api/login",owner)
        client.call("PUT",file_path,blob,required=201,**{"If-None-Match":"*"})
        client.call("PUT",draft_path,selected,required=201,**{"If-None-Match":"*"})
        ctl("backup",str(snap))
    ctl("restore",str(snap),str(restored))
    with server(["node","server.mjs"],swayam,{**env,"TC_DB":str(restored)},ready):
        client.call("GET",draft_path,required=401)
        reader=sclient();reader.call("POST","/api/login",owner)
        assert reader.call("GET",draft_path)["value"]==selected
        assert reader.call("GET",file_path)==blob
        other=sclient();other.call("POST","/api/login",outsider)
        other.call("GET",draft_path,required=404);other.call("GET",file_path,required=404)
    print("Swayam: saved the exported draft and media over HTTPS, restored them from backup, revoked old sessions and isolated the other company.")
