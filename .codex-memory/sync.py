"""Transactional working-tree sync. No Git hooks or running service required."""
import argparse
import json
import os
import sqlite3
import subprocess
import time
from datetime import datetime, timezone
from pathlib import PurePosixPath

from indexer import HERE, MANIFEST, ROOT, allowed, digest, extract, scan_js

DB = HERE / "graph.sqlite"
SCHEMA = """
CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT);
CREATE TABLE files(path TEXT PRIMARY KEY,stamp TEXT,hash TEXT);
CREATE TABLE nodes(id TEXT UNIQUE,kind TEXT,label TEXT,path TEXT,start INT,end INT,
                   hash TEXT,indexed TEXT,provenance TEXT);
CREATE INDEX by_file ON nodes(path);
CREATE INDEX by_kind ON nodes(kind);
CREATE TABLE refs(owner TEXT,src TEXT,rel TEXT,dst TEXT,line INT,provenance TEXT,
                  PRIMARY KEY(owner,src,rel,dst,line)) WITHOUT ROWID;
CREATE INDEX outgoing ON refs(src,rel);
CREATE INDEX incoming ON refs(dst,rel);
-- Keep import references even when a target vanishes. Only resolved edges are visible.
CREATE VIEW edges AS SELECT r.* FROM refs r JOIN nodes a ON r.src=a.id JOIN nodes b ON r.dst=b.id;
"""
FTS = """
CREATE VIRTUAL TABLE search USING fts5(id,label,kind,path);
CREATE TRIGGER ins AFTER INSERT ON nodes BEGIN
 INSERT INTO search(rowid,id,label,kind,path) VALUES(new.rowid,new.id,new.label,new.kind,new.path);
END;
CREATE TRIGGER del AFTER DELETE ON nodes BEGIN DELETE FROM search WHERE rowid=old.rowid; END;
"""


def git(*args):
    result=subprocess.run(["git",*args],cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    if result.returncode:
        raise RuntimeError("Git failed: "+args[0])
    return result.stdout.decode("utf8","surrogateescape")


def snapshot(db,deep=False):
    meta=dict(db.execute("SELECT * FROM meta"))
    branch=git("rev-parse","--abbrev-ref","HEAD").strip()
    head=git("rev-parse","HEAD").strip()
    paths=set(git("ls-files","-z","--cached","--others","--exclude-standard").split("\0"))
    dirty={s[3:] for s in git("status","-z","--porcelain=v1","--no-renames","-uall").split("\0") if s}
    old=meta.get("head",head)
    if old!=head:
        try:
            dirty.update(git("diff","--name-only","--no-renames","-z",old,head).split("\0"))
        except RuntimeError:  # Previous commit was pruned.
            deep=True
    previous={p:(s,h) for p,s,h in db.execute("SELECT * FROM files")}
    roles=MANIFEST["files"]
    previous_roles=json.loads(meta.get("roles","{}"))
    seen=set()
    changed={}
    stamps=[]
    for p in sorted(paths, key=lambda path: (path not in dirty, path)):
        if not p or not allowed(p):
            continue
        f=ROOT/p
        if not f.is_file() or f.is_symlink() or not f.resolve().is_relative_to(ROOT):
            continue
        st=f.stat()
        if st.st_size>2_000_000:
            continue
        stamp=f"{st.st_size}:{st.st_mtime_ns}:{st.st_ctime_ns}"
        before,sha=previous.get(p,(None,None))
        role_changed=roles.get(p)!=previous_roles.get(p)
        if stamp!=before or deep or role_changed or (p in dirty and old!=head):
            data=f.read_bytes()
            if b"\0" in data:
                continue
            h=digest(data)
            if h!=sha or role_changed:
                changed[p]=data.decode("utf-8-sig")
            if stamp!=before or h!=sha or role_changed:
                stamps.append((p,stamp,h))
        seen.add(p)
    return head,branch,changed,sorted(previous.keys()-seen),stamps,meta


def create(path):
    db=sqlite3.connect(path,timeout=20)
    db.executescript(SCHEMA)
    try:
        db.executescript(FTS)
    except sqlite3.OperationalError as e:
        if "no such module" not in str(e):
            raise
    db.execute("PRAGMA user_version="+str(int(MANIFEST["schema"])))
    return db


def apply(db,snap):
    head,branch,changed,deleted,stamps,meta=snap
    now=datetime.now(timezone.utc).isoformat(timespec="microseconds")
    js=scan_js(changed)
    affected=set(changed)|set(deleted)
    for p in affected:
        db.execute("DELETE FROM refs WHERE owner=?",(p,))
        db.execute("DELETE FROM nodes WHERE path=? AND kind NOT IN ('directory','configuration','package')",(p,))
        db.execute("DELETE FROM files WHERE path=?",(p,))
    db.executemany("INSERT OR REPLACE INTO files VALUES(?,?,?)",stamps)
    for p,s in changed.items():
        nodes,refs=extract(p,s,js)
        lines=s.splitlines(keepends=True)
        for key,kind,label,start,end,prov in nodes:
            sha=digest("".join(lines[start-1:end]).encode())
            db.execute("INSERT OR IGNORE INTO nodes VALUES(?,?,?,?,?,?,?,?,?)",
                       (key,kind,label,p,start,end,sha,now,prov))
        child=p
        for parent in PurePosixPath(p).parents:
            refs.append(("dir:"+str(parent),"CONTAINS",child,1,"verified"))
            child="dir:"+str(parent)
        db.executemany("INSERT OR IGNORE INTO refs VALUES(?,?,?,?,?,?)",
                       [(p,*r) for r in refs])
    if affected:
        # Synthetic nodes are shared across files. Retarget only when their source changes.
        shared={}
        for owner,src,dst,line in db.execute("""SELECT owner,src,dst,line FROM refs
            WHERE src LIKE 'dir:%' OR dst LIKE 'config:%' OR dst LIKE 'pkg:%' ORDER BY owner,line"""):
            key=src if src.startswith("dir:") else dst
            shared.setdefault(key,(owner,line))
        existing={key:(p,i) for key,p,i in db.execute(
            "SELECT id,path,start FROM nodes WHERE kind IN ('directory','configuration','package')")}
        for key in existing.keys()-shared.keys():
            db.execute("DELETE FROM nodes WHERE id=?",(key,))
        for key,(owner,line) in shared.items():
            prefix,name=key.split(":",1)
            kind={"dir":"directory","config":"configuration","pkg":"package"}[prefix]
            path=name if prefix=="dir" else owner
            if existing.get(key)==(path,line):
                continue
            db.execute("DELETE FROM nodes WHERE id=?",(key,))
            db.execute("INSERT INTO nodes VALUES(?,?,?,?,?,?,?,?,?)",
                       (key,kind,name,path,line,line,digest(key.encode()),now,"verified"))
    for k,v in [("head",head),("branch",branch),("roles",json.dumps(MANIFEST["files"],sort_keys=True))]:
        if meta.get(k)!=v:
            db.execute("INSERT OR REPLACE INTO meta VALUES(?,?)",(k,v))


def sync(check=False,rebuild=False,health=False,deep=False):
    start=time.perf_counter()
    db=None
    reason="requested" if rebuild else "missing"
    if DB.exists() and not rebuild:
        db=sqlite3.connect(DB,timeout=20)
        try:
            reason="incompatible"
            if db.execute("PRAGMA user_version").fetchone()[0]==MANIFEST["schema"]:
                db.execute("SELECT * FROM edges LIMIT 0")
                if not health or db.execute("PRAGMA quick_check").fetchone()[0]=="ok":
                    reason=None
                else:
                    reason="corrupt"
        except sqlite3.DatabaseError as e:
            if getattr(e,"sqlite_errorcode",0) not in (sqlite3.SQLITE_CORRUPT,sqlite3.SQLITE_NOTADB):
                raise
            reason="corrupt"
        if reason:
            db.close()
    if reason and check:
        return {"stale":True,"reason":reason}
    tmp=HERE/f"graph.sqlite.{os.getpid()}.tmp"
    if reason:
        tmp.unlink(missing_ok=True)
        db=create(tmp)
    try:
        db.execute("BEGIN" if check else "BEGIN IMMEDIATE")
        snap=snapshot(db,deep or health)
        head,branch,changed,deleted,_,meta=snap
        stale=bool(changed or deleted or head!=meta.get("head") or branch!=meta.get("branch"))
        if not check:
            apply(db,snap)
        result={"stale":stale if check else False,"branch":branch,"head":head[:10],
                "changed":len(changed),"deleted":len(deleted),"rebuild":reason}
        if check:
            result["paths"]=sorted(changed)[:12]+deleted[:12]
        if health or reason:
            result.update({t:db.execute("SELECT count(*) FROM "+t).fetchone()[0]
                           for t in ("files","nodes","edges")})
            result["fts"]=bool(db.execute("SELECT 1 FROM sqlite_master WHERE name='search'").fetchone())
        db.commit()
    finally:
        db.close()
    if reason:
        os.replace(tmp,DB)
    result["ms"]=round(1000*(time.perf_counter()-start),1)
    return result


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    for flag in ("check","rebuild","health","deep"):
        parser.add_argument("--"+flag,action="store_true")
    args=parser.parse_args()
    report=sync(**vars(args))
    print(json.dumps(report))
    raise SystemExit(int(report["stale"]))
