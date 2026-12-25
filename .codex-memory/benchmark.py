"""Reproducible estimates. No benchmark mutates the working tree or real graph content."""
import json
import math
import sqlite3
import statistics
import tempfile
import time
from pathlib import Path

from indexer import HERE, ROOT, digest
from query import retrieve
from sync import DB, apply, create, snapshot, sync

CASES = [
    ("subject grouping", "semester subject", "js/main.js#renderSubjects",
     ["js/main.js#subjectName","js/main.js#renderSubjects","js/main.js#renderSemesterNotes"],
     ["js/main.js","js/modules/notes.js","index.html"]),
    ("shared header", "shared header", "js/modules/navigation.js#updateAuthShell",
     ["js/modules/navigation.js#updateAuthShell","js/modules/app.js#initShellPage"],
     ["js/modules/navigation.js","js/modules/app.js","js/main.js","dashboard.html"]),
    ("upload preview", "upload preview", "js/upload.js#updatePreview",
     ["js/upload.js#updatePreview","js/upload.js#setSelectedFile"],
     ["js/upload.js","upload.html","js/modules/storage.js"])
]


def ms(start):
    return round((time.perf_counter()-start)*1000,2)


def index_sample():
    with tempfile.TemporaryDirectory() as temp:
        start=time.perf_counter()
        db=create(Path(temp)/"sample.sqlite")
        try:
            with db:
                apply(db,snapshot(db))
            initial=ms(start)
            start=time.perf_counter()
            head,branch,changed,deleted,stamps,meta=snapshot(db)
            assert not changed and not deleted
            path="js/upload.js"
            changed[path]=(ROOT/path).read_text(encoding="utf8")+"\n// simulated edit\n"
            stamps.append((path,"simulation",digest(changed[path].encode())))
            with db:
                apply(db,(head,branch,changed,deleted,stamps,meta))
            return {"cold_ms":initial,"one_js_edit_ms":ms(start)}
        finally:
            db.close()


def size(count,byte_count):
    return dict(files=count,bytes=byte_count,estimated_tokens=math.ceil(byte_count/4))


def bench(db,case):
    task,terms,key,symbols,paths=case
    baseline=sum(len((ROOT/p).read_bytes()) for p in paths)
    timings=[]
    for _ in range(5):
        start=time.perf_counter()
        results=retrieve(db,"search",terms,limit=5)+"\n"+retrieve(db,"deps",key,limit=5)
        timings.append(ms(start))
    metadata=len(results.encode())+(HERE/"overview.md").stat().st_size
    ranges={}
    for symbol in symbols:
        path,first,last=db.execute("SELECT path,start,end FROM nodes WHERE id=?",(symbol,)).fetchone()
        ranges.setdefault(path,set()).update(range(first,last+1))
    source=0
    for path,lines in ranges.items():
        with (ROOT/path).open("rb") as stream:
            for i,line in enumerate(stream,1):
                if i in lines:
                    source+=len(line)
                if i>=max(lines):
                    break
    return dict(task=task,baseline=size(len(paths),baseline),
                memory=size(len(ranges),source+metadata),metadata_bytes=metadata,
                median_query_pair_ms=statistics.median(timings))


if __name__=="__main__":
    sync()
    result=index_sample()
    result["no_change_ms"]=sync()["ms"]
    conn=sqlite3.connect(DB)
    try:
        cases=[bench(conn,c) for c in CASES]
        result["cases"]=cases
        for key in ["memory","baseline"]:
            result[key]={k:sum(c[key][k] for c in cases) for k in cases[0][key]}
        result["estimated_reduction_pct"]=round(100*(1-result["memory"]["bytes"]/result["baseline"]["bytes"]),1)
        print(json.dumps(result,indent=2))
    finally:
        conn.close()
