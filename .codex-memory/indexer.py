"""Metadata-only extraction for the NotePilot working tree."""
import ast
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path, PurePosixPath

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
MANIFEST = json.loads((HERE / "manifest.json").read_text(encoding="utf8"))
LOGS = {".codex-memory/" + x + ".jsonl" for x in ("decisions", "tasks")}
EXAMPLES = {".env.example", "backend/.dev.vars.example", "js/env.example.js", "js/env.js"}
SKIP = {".git", "build", "dist", "vendor", "out", "_site", ".cache", ".wrangler", "coverage",
        "node_modules", "__pycache__", ".venv", "assets", "generated", "target", "fixtures"}
SENSITIVE = re.compile(r"(?i)(^|/)(\.env|\.dev\.vars|secrets?|credentials?|private|service.account|.*\.local\.|\.npmrc)|(?:package-lock|lock|\.min)\.")
SUFFIX = {".html", ".css", ".js", ".mjs", ".py", ".md", ".json", ".toml", ".rules", ".yaml", ".yml"}
KINDS = {"file","directory","module","function","symbol","class","interface","api","entity",
         "configuration","test","feature","bug","decision","task","package"}
REL = set("CONTAINS IMPORTS EXPORTS CALLS DEPENDS_ON IMPLEMENTS EXTENDS TESTS CONFIGURES READS WRITES AFFECTS RELATES_TO SUPERSEDES".split())


def allowed(path):
    p = PurePosixPath(path)
    if p.is_absolute() or ".." in p.parts or set(p.parts) & SKIP:
        return False
    if any(re.search(r"(?i)(auth[-_.]?tokens?|passwords?|credentials?|id_rsa|keyfile|private[-_.]?key|secrets?)(?:[.-]|$)",part) for part in p.parts):
        return False
    if path in LOGS or path in EXAMPLES:
        return True
    if SENSITIVE.search(path) or p.name.startswith("graph.sqlite"):
        return False
    if p.suffix not in SUFFIX or p.name.endswith((".bundle.js", ".generated.js")):
        return False
    return not path.startswith(".codex-memory/") or p.name in {
        "README.md", "overview.md", "manifest.json", "sync.py", "query.py", "indexer.py",
        "scan.mjs", "test_memory.py", "benchmark.py"}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def scan_js(sources):
    batch = {p:s for p,s in sources.items() if p.endswith((".js",".mjs")) and p not in EXAMPLES}
    if not batch:
        return {}
    result = subprocess.run(["node", str(HERE/"scan.mjs")], cwd=ROOT, check=True,
                            input=json.dumps(batch).encode(), stdout=subprocess.PIPE)
    return json.loads(result.stdout)


def check_record(rec):
    if set(rec) != {"id","kind","summary","links","date","provenance"}:
        raise ValueError("Unexpected journal fields")
    if rec["kind"] not in {"decision","task","bug","feature","entity","interface"}:
        raise ValueError("Unsupported journal type")
    if not re.fullmatch(r"[a-z][a-zA-Z0-9-]{1,60}",rec["id"]):
        raise ValueError("Use a short lowercase slug")
    if rec["provenance"] not in ("verified","inferred","reported"):
        raise ValueError("Invalid provenance")
    if not re.fullmatch(r"\d{4}-\d\d-\d\d",rec["date"]):
        raise ValueError("Expected ISO date")
    if not rec["summary"].strip() or len(rec["summary"])>500:
        raise ValueError("Use a brief summary")
    for kind, target in rec["links"]:
        if kind not in REL or not re.fullmatch(r"[\w./#: -]{1,160}",target):
            raise ValueError("Invalid link")
    if re.search(r"(?i)https?://|@|\b(?:bearer|password|credential|token|secret|private.key|api.key)\b|[\w-]{35,}|[=\r\n]", json.dumps(rec,ensure_ascii=False)):
        raise ValueError("Do not include sensitive material in records")


def extract(path, text, js):
    """Yield nodes + unresolved edges. No source literals, comments or arbitrary prose."""
    nodes, edges = [], []
    def add(key, kind, label, start=1, end=None, provenance="verified"):
        assert kind in KINDS
        nodes.append((key, kind, label, start, end or start, provenance))
    def edge(a, kind, b, line=1, inferred=False):
        assert kind in REL
        edges.append((a,kind,b,line,"inferred" if inferred else "verified"))
    lines = text.splitlines()
    add(path, "file", MANIFEST["files"].get(path, PurePosixPath(path).name), 1, len(lines) or 1)
    if path in LOGS:
        for i, line in enumerate(lines,1):
            if not line.strip():
                continue
            r = json.loads(line)
            check_record(r)
            key = ("db" if r["kind"]=="entity" else r["kind"])+":"+r["id"]
            add(key,r["kind"],r["date"]+" "+r["summary"],i,i,r["provenance"])
            for kind,target in r["links"]:
                edge(key,kind,target,i,r["provenance"]!="verified")
    elif path in js:
        for item in js[path]["nodes"]:
            add(*item)
        for item in js[path]["edges"]:
            edge(*item)
        if path.startswith("backend/test/"):
            for a,k,b,line,_ in list(edges):
                if k=="IMPORTS" and a==path:
                    edge(path,"TESTS",b,line,True)
    elif path.endswith(".py"):
        tree=ast.parse(text,filename=path)
        for n in tree.body:
            if isinstance(n,(ast.FunctionDef,ast.ClassDef)):
                add(path+"#"+n.name,"class" if isinstance(n,ast.ClassDef) else "function",n.name,n.lineno,n.end_lineno)
            elif isinstance(n,ast.ImportFrom) and n.module:
                if n.module not in sys.stdlib_module_names:
                    edge(path,"IMPORTS",".codex-memory/"+n.module+".py",n.lineno)
            elif isinstance(n,ast.Import):
                for a in n.names:
                    if a.name not in sys.stdlib_module_names:
                        edge(path,"IMPORTS",".codex-memory/"+a.name+".py",n.lineno)
    elif path.endswith(".html"):
        for i,line in enumerate(lines,1):
            for link in re.findall(r'(?:href|src)="\./([\w./-]+\.(?:css|js|html))',line):
                edge(path,"DEPENDS_ON",link,i)
    elif path.endswith(".css"):
        for i,line in enumerate(lines,1):
            m=re.match(r"^(?:@keyframes |\.|#|:root\.)((?:[\w-]+))(?=[ :,\[{])",line)
            if m:
                add(path+"#"+m[1],"symbol",m[1],i)
    if path in EXAMPLES or path.endswith(".toml"):
        for i,line in enumerate(lines,1):
            m=re.match(r"\s*(?:#\s*-\s*)?([A-Za-z_][\w]*)\s*(?:[=:]|$)",line)
            if m:
                edge(path,"CONFIGURES","config:"+m[1],i)
    if path.endswith((".js",".html")) and path not in EXAMPLES:
        for domain in ("accounts.google.com","drive.google.com","firestore.googleapis.com",
                       "identitytoolkit.googleapis.com","securetoken.googleapis.com","www.googleapis.com"):
            for i,line in enumerate(lines,1):
                if "https://"+domain+"/" in line:
                    edge(path,"DEPENDS_ON","pkg:"+domain,i,True)
                    break
    if path=="js/modules/config.js":
        for i,line in enumerate(lines,1):
            if "/api/config" in line:
                edge(path+"#loadRemoteConfig","CALLS","api:GET /api/config",i,True)
    if path=="backend/package.json":
        package=json.loads(text)
        for name in [*package.get("dependencies",{}),*package.get("devDependencies",{})]:
            if re.fullmatch(r"[\w@./-]+",name):
                edge(path,"DEPENDS_ON","pkg:"+name)
    if path==".codex-memory/scan.mjs":
        for dep in ["acorn","acorn-walk"]:
            edge(path,"DEPENDS_ON","pkg:"+dep,inferred=True)
    if path==".github/workflows/deploy.yml":
        edge(path,"DEPENDS_ON","scripts/version-assets.mjs",inferred=True)
    if path=="backend/wrangler.toml":
        edge(path,"CONFIGURES","backend/src/index.js",inferred=True)
    if path=="firestore.rules":
        for i,line in enumerate(lines,1):
            for name in re.findall(r"match /(users|notes|savedNotes|likedNotes|comments)/",line):
                edge(path,"CONFIGURES","db:"+name,i)
    for key,kind,_,start,_,_ in nodes[1:]:
        edge(path,"CONTAINS",key,start)
    return nodes,edges
