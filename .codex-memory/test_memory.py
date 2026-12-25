"""Integration checks in a disposable git checkout, never on application files."""
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE=Path(__file__).resolve().parent


class MemoryTest(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root=Path(temp.name)
        self.mem=self.root/".codex-memory"
        self.mem.mkdir()
        for name in ("sync.py","indexer.py","query.py","scan.mjs","manifest.json"):
            shutil.copy(HERE/name,self.mem)
        self.db=self.mem/"graph.sqlite"
        self.git("init","-q","-b","main")
        self.git("config","user.email","test@example.invalid")
        self.git("config","user.name","Memory Test")
        self.write("a.js","export function alpha(){return 1}")
        self.write("b.js",'import {alpha as use} from "./a.js"; export function beta(){return use()}')
        self.write(".gitignore",".codex-memory/graph.sqlite*\n__pycache__/\n")
        self.git("add",".")
        self.git("commit","-qm","base")
        self.assertEqual(self.sync()["rebuild"],"missing")

    def git(self,*args):
        subprocess.run(["git",*args],cwd=self.root,check=True,capture_output=True)

    def write(self,name,content):
        (self.root/name).write_text(content,encoding="utf8")

    def run_cli(self,script,*args,code=0):
        env=dict(os.environ,NODE_PATH=str(HERE.parent/"backend/node_modules"),PYTHONUTF8="1")
        result=subprocess.run([sys.executable,str(self.mem/script),*args],cwd=self.root,
                              env=env,capture_output=True,text=True,encoding="utf8")
        self.assertEqual(result.returncode,code,result.stderr)
        return result.stdout

    def sync(self,*args,code=0):
        return json.loads(self.run_cli("sync.py",*args,code=code))

    def query(self,*args,code=0):
        return self.run_cli("query.py",*args,code=code)

    def rows(self,sql):
        db=sqlite3.connect(self.db)
        try:
            return db.execute(sql).fetchall()
        finally:
            db.close()

    def test_persistence_and_queries(self):
        original=self.rows("SELECT id,indexed FROM nodes ORDER BY id")
        self.assertIn("a.js#alpha",self.query("search","alpha"))
        self.assertIn("a.js#alpha",self.query("deps","beta"))
        self.assertIn("b.js",self.query("impact","a.js"))
        self.assertLessEqual(len(self.query("search","alpha","--budget","16").encode()),64)
        self.assertEqual(self.sync("--health")["changed"],0)
        self.assertEqual(original,self.rows("SELECT id,indexed FROM nodes ORDER BY id"))

    def test_incremental(self):
        unchanged=self.rows("SELECT indexed FROM nodes WHERE id='b.js#beta'")
        self.write("a.js","export function other(){}")
        self.assertTrue(self.sync("--check",code=1)["stale"])
        self.assertEqual(self.sync()["changed"],1)
        self.assertNotIn("alpha",self.query("deps","beta"))
        self.assertEqual(unchanged,self.rows("SELECT indexed FROM nodes WHERE id='b.js#beta'"))
        self.git("add","a.js")
        self.write("a.js","export function alpha(){}")
        self.assertIn("alpha",self.query("deps","beta"))
        self.write("c.js","export class Student {}")
        self.assertIn("class c.js#Student",self.query("search","Student"))
        self.git("mv","b.js","d.js")
        report=self.sync()
        self.assertEqual((report["changed"],report["deleted"]),(1,1))
        self.assertIn("d.js#beta",self.query("deps","alpha"))
        (self.root/"d.js").unlink()
        self.assertEqual(self.sync()["deleted"],1)
        self.assertFalse(self.rows("SELECT 1 FROM edges WHERE src LIKE 'd.js%' OR dst LIKE 'b.js%'"))

    def test_forwarded_exports(self):
        self.write("forward.js",'import {alpha} from "./a.js"; export {alpha as alias};')
        self.write("use.js",'import {alias} from "./forward.js"; export function invoke(){alias()}')
        self.assertIn("a.js#alpha",self.query("deps","invoke","--depth","2"))
        self.write("forward.js","export function replacement(){}")
        self.assertNotIn("forward.js#alias",self.query("deps","invoke","--depth","2"))

    def test_branch_head(self):
        self.git("switch","-qc","alternate")
        self.assertTrue(self.sync("--check",code=1)["stale"])
        self.write("a.js","export function alternate(){}")
        self.git("add","a.js")
        self.assertEqual(self.sync()["changed"],1)
        self.git("commit","-qm","changed")
        self.assertTrue(self.sync("--check",code=1)["stale"])
        self.assertEqual(self.sync()["changed"],0)
        self.git("switch","-q","main")
        self.assertEqual(self.sync()["branch"],"main")
        self.assertIn("alpha",self.query("deps","beta"))

    def test_secrets_and_records(self):
        marker="never"+"persist"+"123"
        for path in [".env",".env.example","private.key","credentials.json","secrets.js"]:
            self.write(path,"API_KEY="+marker)
        self.write("example.js",'const accessKey="'+marker+'"; // '+marker)
        self.write("notes.md",marker)
        self.sync()
        self.assertNotIn(marker.encode(),self.db.read_bytes())
        self.assertIn("config:API_KEY",self.query("search","API_KEY"))
        self.query("record","task","rejected","password="+marker,code=1)
        self.query("record","decision","original","Legacy choice","--link","AFFECTS=a.js")
        self.query("record","decision","newer","Updated choice","--link","SUPERSEDES=decision:original")
        self.assertNotIn("Legacy",self.query("search","choice"))
        self.assertIn("SUPERSEDES",self.query("deps","decision:newer"))

    def test_failure_rollback_and_recovery(self):
        self.write("a.js","function (")
        self.run_cli("sync.py",code=1)
        self.assertTrue(self.rows("SELECT 1 FROM nodes WHERE id='a.js#alpha'"))
        self.git("restore","a.js")
        self.db.write_bytes(b"invalid database")
        self.assertEqual(self.sync()["rebuild"],"corrupt")
        self.assertEqual(self.sync("--rebuild")["rebuild"],"requested")


if __name__=="__main__":
    unittest.main(verbosity=2)
